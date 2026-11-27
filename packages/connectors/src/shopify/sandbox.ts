// Shopify sandbox for tests: one local HTTP server that emulates the Admin GraphQL operations the
// connector sends and serves the storefront from the same state, so readLive shows what shoppers see.
//
// Admin API: POST /admin/api/<version>/graphql.json with X-Shopify-Access-Token. Operations are matched
// by operation name and answer with the documented payload shapes, userErrors included
// (shopify.dev/docs/api/admin-graphql: productUpdate, metafieldsSet, metafieldsDelete, pageCreate,
// pageUpdate, themes, theme, themeDuplicate, themeFilesUpsert, themePublish, shop,
// currentAppInstallation). A bad token answers 401; a missing scope answers ACCESS_DENIED. Duplicated
// themes report processing: true to the first ThemeStatus check and finish after it, as large copies do.
// Storefront: /products/<handle>, /pages/<handle> (published pages only) and / rendered through the active
// theme's layout/theme.liquid, or the theme named by ?preview_theme_id=. Only {{ page_title }},
// {{ page_description }}, {{ content_for_header }} and {{ content_for_layout }} are evaluated. The
// autopilot.json_ld metafield is printed as JSON-LD in the head, standing in for the theme snippet that
// does it on a real store. No customers or orders exist here.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { once } from "node:events";
import { SHOPIFY_SCOPES } from "./connector";

export interface SandboxProduct {
  id: string;
  handle: string;
  title: string;
  descriptionHtml: string;
  seo: { title: string | null; description: string | null };
  metafields: Map<string, { id: string; namespace: string; key: string; type: string; value: string }>;
}

export interface SandboxPage {
  id: string;
  handle: string;
  title: string;
  body: string;
  isPublished: boolean;
}

export interface SandboxTheme {
  id: string;
  name: string;
  role: "MAIN" | "UNPUBLISHED";
  processing: boolean;
  files: Map<string, string>;
}

type Vars = Record<string, unknown>;
type Resolver = (v: Vars) => unknown;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const DEFAULT_LAYOUT = `<!doctype html>
<html><head><meta charset="utf-8"><title>{{ page_title }}</title>
<meta name="description" content="{{ page_description }}">
{{ content_for_header }}</head>
<body><header>Studio Nord Shop</header><main>{{ content_for_layout }}</main></body></html>`;

class AccessDenied extends Error {}

export class ShopifySandbox {
  origin = "";
  readonly accessToken = "shpat_sandbox_0000000000000000";
  /** Scopes granted to the app installation. */
  grantedScopes: string[] = [...SHOPIFY_SCOPES];
  readonly products = new Map<string, SandboxProduct>();
  readonly pages = new Map<string, SandboxPage>();
  readonly themes = new Map<string, SandboxTheme>();
  /** Operation names in the order they arrived. */
  readonly operations: string[] = [];
  private server: Server | null = null;
  private seq = 1000;
  private readonly resolvers: Record<string, Resolver>;

  constructor() {
    const main = this.gid("OnlineStoreTheme");
    this.themes.set(main, {
      id: main,
      name: "Dawn",
      role: "MAIN",
      processing: false,
      files: new Map([["layout/theme.liquid", DEFAULT_LAYOUT]]),
    });
    this.resolvers = {
      ShopHealth: () => {
        this.need("read_products");
        return {
          shop: { name: "Studio Nord", myshopifyDomain: "studio-nord.myshopify.com" },
          currentAppInstallation: { accessScopes: this.grantedScopes.map((handle) => ({ handle })) },
        };
      },
      ProductSnapshot: (v) => {
        this.need("read_products");
        const p = this.products.get(String(v.id));
        if (!p) return { product: null };
        const mf = p.metafields.get("autopilot.json_ld");
        return {
          product: {
            id: p.id,
            handle: p.handle,
            descriptionHtml: p.descriptionHtml,
            seo: p.seo,
            metafield: mf ? { id: mf.id, value: mf.value } : null,
          },
        };
      },
      ProductUpdate: (v) => {
        this.need("write_products");
        const input = v.product as {
          id: string;
          seo?: { title?: string; description?: string };
          descriptionHtml?: string;
        };
        const p = this.products.get(input.id);
        if (!p)
          return {
            productUpdate: {
              product: null,
              userErrors: [{ field: ["id"], message: "Product does not exist" }],
            },
          };
        if (input.seo?.title !== undefined) p.seo.title = input.seo.title || null;
        if (input.seo?.description !== undefined) p.seo.description = input.seo.description || null;
        if (input.descriptionHtml !== undefined) p.descriptionHtml = input.descriptionHtml;
        return { productUpdate: { product: { id: p.id, handle: p.handle }, userErrors: [] } };
      },
      MetafieldsSet: (v) => {
        this.need("write_products");
        const out = [];
        for (const m of v.metafields as {
          ownerId: string;
          namespace: string;
          key: string;
          type: string;
          value: string;
        }[]) {
          const p = this.products.get(m.ownerId);
          if (!p)
            return {
              metafieldsSet: {
                metafields: [],
                userErrors: [
                  { field: ["metafields", "0", "ownerId"], message: "Owner does not exist", code: "INVALID" },
                ],
              },
            };
          if (m.type === "json") {
            try {
              JSON.parse(m.value);
            } catch {
              return {
                metafieldsSet: {
                  metafields: [],
                  userErrors: [
                    {
                      field: ["metafields", "0", "value"],
                      message: "Value is invalid JSON",
                      code: "INVALID_VALUE",
                    },
                  ],
                },
              };
            }
          }
          const k = `${m.namespace}.${m.key}`;
          const mf = {
            id: p.metafields.get(k)?.id ?? this.gid("Metafield"),
            namespace: m.namespace,
            key: m.key,
            type: m.type,
            value: m.value,
          };
          p.metafields.set(k, mf);
          out.push({ id: mf.id, namespace: mf.namespace, key: mf.key });
        }
        return { metafieldsSet: { metafields: out, userErrors: [] } };
      },
      MetafieldsDelete: (v) => {
        this.need("write_products");
        const deleted = [];
        for (const m of v.metafields as { ownerId: string; namespace: string; key: string }[]) {
          const k = `${m.namespace}.${m.key}`;
          if (this.products.get(m.ownerId)?.metafields.delete(k)) deleted.push(m);
          else deleted.push(null);
        }
        return { metafieldsDelete: { deletedMetafields: deleted, userErrors: [] } };
      },
      PageCreate: (v) => {
        this.need("write_content");
        const input = v.page as { title?: string; body?: string; handle?: string; isPublished?: boolean };
        if (!input.title)
          return {
            pageCreate: {
              page: null,
              userErrors: [{ code: "BLANK", field: ["title"], message: "Title can't be blank" }],
            },
          };
        const handle =
          input.handle ??
          input.title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "");
        if ([...this.pages.values()].some((p) => p.handle === handle)) {
          return {
            pageCreate: {
              page: null,
              userErrors: [{ code: "TAKEN", field: ["handle"], message: "Handle has already been taken" }],
            },
          };
        }
        const page: SandboxPage = {
          id: this.gid("Page"),
          handle,
          title: input.title,
          body: input.body ?? "",
          isPublished: input.isPublished ?? true,
        };
        this.pages.set(page.id, page);
        return {
          pageCreate: {
            page: { id: page.id, handle, title: page.title, isPublished: page.isPublished },
            userErrors: [],
          },
        };
      },
      PageUpdate: (v) => {
        this.need("write_content");
        const page = this.pages.get(String(v.id));
        if (!page)
          return {
            pageUpdate: {
              page: null,
              userErrors: [{ code: "NOT_FOUND", field: ["id"], message: "Page does not exist" }],
            },
          };
        const input = v.page as Partial<SandboxPage>;
        if (input.title !== undefined) page.title = input.title;
        if (input.body !== undefined) page.body = input.body;
        if (input.isPublished !== undefined) page.isPublished = input.isPublished;
        return {
          pageUpdate: {
            page: { id: page.id, handle: page.handle, isPublished: page.isPublished },
            userErrors: [],
          },
        };
      },
      MainTheme: () => {
        this.need("read_themes");
        return {
          themes: { nodes: [...this.themes.values()].filter((t) => t.role === "MAIN").map(this.themeOut) },
        };
      },
      ThemeStatus: (v) => {
        this.need("read_themes");
        const t = this.themes.get(String(v.id));
        if (!t) return { theme: null };
        const out = this.themeOut(t);
        t.processing = false;
        return { theme: out };
      },
      ThemeDuplicate: (v) => {
        this.need("write_themes");
        const src = this.themes.get(String(v.id));
        if (!src)
          return {
            themeDuplicate: {
              newTheme: null,
              userErrors: [{ field: ["id"], message: "Theme does not exist" }],
            },
          };
        const t: SandboxTheme = {
          id: this.gid("OnlineStoreTheme"),
          name: String(v.name ?? `Copy of ${src.name}`),
          role: "UNPUBLISHED",
          processing: true,
          files: new Map(src.files),
        };
        this.themes.set(t.id, t);
        return { themeDuplicate: { newTheme: this.themeOut(t), userErrors: [] } };
      },
      ThemeFilesUpsert: (v) => {
        this.need("write_themes");
        const t = this.themes.get(String(v.themeId));
        const fail = (message: string) => ({
          themeFilesUpsert: {
            upsertedThemeFiles: [],
            job: null,
            userErrors: [{ field: ["themeId"], message, filename: null, code: "INVALID" }],
          },
        });
        if (!t) return fail("Theme does not exist");
        if (t.processing) return fail("Theme is still being processed");
        const files = v.files as { filename: string; body: { type: string; value: string } }[];
        for (const f of files) t.files.set(f.filename, f.body.value);
        return {
          themeFilesUpsert: {
            upsertedThemeFiles: files.map((f) => ({ filename: f.filename })),
            job: null,
            userErrors: [],
          },
        };
      },
      ThemePublish: (v) => {
        this.need("write_themes");
        const t = this.themes.get(String(v.id));
        if (!t)
          return {
            themePublish: { theme: null, userErrors: [{ field: ["id"], message: "Theme does not exist" }] },
          };
        if (t.processing)
          return {
            themePublish: {
              theme: null,
              userErrors: [{ field: ["id"], message: "Theme is still being processed" }],
            },
          };
        for (const other of this.themes.values()) if (other.role === "MAIN") other.role = "UNPUBLISHED";
        t.role = "MAIN";
        return { themePublish: { theme: { id: t.id, role: t.role }, userErrors: [] } };
      },
    };
  }

  private gid(type: string) {
    return `gid://shopify/${type}/${++this.seq}`;
  }

  private themeOut = (t: SandboxTheme) => ({
    id: t.id,
    name: t.name,
    role: t.role,
    processing: t.processing,
  });

  private need(scope: string) {
    if (!this.grantedScopes.includes(scope))
      throw new AccessDenied(`Access denied. Required access: \`${scope}\` access scope.`);
  }

  addProduct(p: {
    handle: string;
    title: string;
    descriptionHtml: string;
    seo?: { title: string | null; description: string | null };
  }): SandboxProduct {
    const product: SandboxProduct = {
      ...p,
      id: this.gid("Product"),
      seo: p.seo ?? { title: null, description: null },
      metafields: new Map(),
    };
    this.products.set(product.id, product);
    return product;
  }

  mainTheme(): SandboxTheme {
    return [...this.themes.values()].find((t) => t.role === "MAIN")!;
  }

  async start(): Promise<string> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((e: unknown) => {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ errors: [{ message: String(e) }] }));
      });
    });
    this.server = server.listen(0, "127.0.0.1");
    await once(server, "listening");
    // AddressInfo: listen() on a TCP port always reports an object address.
    const address = server.address() as AddressInfo;
    this.origin = `http://127.0.0.1:${address.port}`;
    return this.origin;
  }

  async close() {
    const server = this.server;
    this.server = null;
    if (!server) return;
    server.close();
    server.closeAllConnections();
    await once(server, "close");
  }

  private send(res: ServerResponse, status: number, type: string, body: string) {
    res.writeHead(status, { "Content-Type": type });
    res.end(body);
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", this.origin);
    if (/^\/admin\/api\/\d{4}-\d{2}\/graphql\.json$/.test(url.pathname)) {
      if (req.method !== "POST")
        return this.send(res, 405, "application/json", JSON.stringify({ errors: "Method not allowed" }));
      if (req.headers["x-shopify-access-token"] !== this.accessToken) {
        return this.send(
          res,
          401,
          "application/json",
          JSON.stringify({
            errors: "[API] Invalid API key or access token (unrecognized login or wrong password)",
          }),
        );
      }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const { query, variables } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
        query: string;
        variables?: Vars;
      };
      const name = query.match(/^\s*(?:query|mutation)\s+(\w+)/)?.[1] ?? "";
      const resolver = this.resolvers[name];
      if (!resolver)
        return this.send(
          res,
          200,
          "application/json",
          JSON.stringify({
            errors: [{ message: `Sandbox does not emulate operation ${name || "(anonymous)"}` }],
          }),
        );
      this.operations.push(name);
      try {
        return this.send(res, 200, "application/json", JSON.stringify({ data: resolver(variables ?? {}) }));
      } catch (e) {
        if (!(e instanceof AccessDenied)) throw e;
        return this.send(
          res,
          200,
          "application/json",
          JSON.stringify({
            data: null,
            errors: [{ message: e.message, extensions: { code: "ACCESS_DENIED" } }],
          }),
        );
      }
    }
    return this.storefront(url, res);
  }

  private storefront(url: URL, res: ServerResponse) {
    const previewId = url.searchParams.get("preview_theme_id");
    const theme =
      (previewId && this.themes.get(`gid://shopify/OnlineStoreTheme/${previewId}`)) || this.mainTheme();
    const layout = theme.files.get("layout/theme.liquid") ?? DEFAULT_LAYOUT;
    const render = (status: number, title: string, description: string, header: string, body: string) =>
      this.send(
        res,
        status,
        "text/html; charset=utf-8",
        layout.replace(
          /\{\{\s*(\w+)[^}]*\}\}/g,
          (_, name: string) =>
            ({
              page_title: esc(title),
              page_description: esc(description),
              content_for_header: header,
              content_for_layout: body,
            })[name] ?? "",
        ),
      );
    const [, kind, handle] = url.pathname.match(/^\/(products|pages)\/([^/]+)\/?$/) ?? [];
    if (kind === "products") {
      const p = [...this.products.values()].find((x) => x.handle === handle);
      if (p) {
        const ld = p.metafields.get("autopilot.json_ld");
        const header = ld
          ? `<script type="application/ld+json">${ld.value.replace(/</g, "\\u003c")}</script>`
          : "";
        return render(
          200,
          p.seo.title ?? p.title,
          p.seo.description ?? "",
          header,
          `<h1>${esc(p.title)}</h1><div class="product__description">${p.descriptionHtml}</div>`,
        );
      }
    }
    if (kind === "pages") {
      const page = [...this.pages.values()].find((x) => x.handle === handle && x.isPublished);
      if (page)
        return render(
          200,
          page.title,
          "",
          "",
          `<h1>${esc(page.title)}</h1><div class="rte">${page.body}</div>`,
        );
    }
    if (url.pathname === "/") {
      const list = [...this.products.values()]
        .map((p) => `<li><a href="/products/${p.handle}">${esc(p.title)}</a></li>`)
        .join("");
      return render(200, "Studio Nord Shop", "", "", `<ul>${list}</ul>`);
    }
    return render(404, "404 Not Found", "", "", "<h1>Page not found</h1>");
  }
}
