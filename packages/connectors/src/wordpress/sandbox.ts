// WordPress sandbox for tests: one local HTTP server that emulates the parts of WordPress the connector
// calls and serves the public site from the same state, so readLive shows what visitors see.
//
// Emulated (shapes from developer.wordpress.org/rest-api/reference/posts and /pages):
//   GET  /wp-json/wp/v2/{posts|pages}?slug=&status=&context=edit&per_page=   list
//   GET  /wp-json/wp/v2/{posts|pages}/<id>?context=edit                       item (raw fields need auth)
//   POST /wp-json/wp/v2/{posts|pages}                                         create (status defaults to draft)
//   POST|PUT|PATCH /wp-json/wp/v2/{posts|pages}/<id>                          update, including status
//   Errors use the core shape { code, message, data: { status } }; app passwords use Basic auth.
// Helper plugin routes (as autopilot-helper.php defines them, all need edit_pages):
//   GET status, GET|POST seo/<id>, POST preview/<id>, POST drafts, GET|DELETE drafts/<id>,
//   POST drafts/<id>/apply, GET|POST redirects, POST|DELETE redirects/<id>, GET log
// Public site: /<slug>/ and /?p=<id> show published items only, with the SEO title, meta description and
// JSON-LD from post meta. ?autopilot_preview=<token> shows a draft or pending change to the token holder.
// Active redirects answer 301 before anything else. Users and comments do not exist here.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

type Status = "publish" | "draft" | "pending" | "private" | "future";

export interface SandboxItem {
  id: number;
  type: "post" | "page";
  slug: string;
  title: string;
  content: string;
  status: Status;
  modified: string;
}

interface Seo {
  title: string;
  description: string;
  schema: unknown;
}

interface PendingDraft {
  id: string;
  post_id: number;
  title?: string;
  content?: string;
  seo?: Partial<Seo>;
  created: string;
}

interface Redirect {
  id: number;
  from: string;
  to: string;
  active: boolean;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export class WordPressSandbox {
  origin = "";
  readonly username = "autopilot";
  /** Shown with spaces, as WordPress displays application passwords. */
  readonly applicationPassword = "abcd EFGH 1234 ijkl MNOP 5678";
  readonly items = new Map<number, SandboxItem>();
  readonly seo = new Map<number, Seo>();
  readonly drafts = new Map<string, PendingDraft>();
  readonly previews = new Map<string, { postId: number; draftId?: string }>();
  readonly redirects: Redirect[] = [];
  readonly log: { id: number; action: string; object_id: number; date: string }[] = [];
  private server: Server | null = null;
  private nextId = 100;

  constructor(seed: Omit<SandboxItem, "id" | "modified">[] = []) {
    for (const s of seed) this.addItem(s);
  }

  addItem(s: Omit<SandboxItem, "id" | "modified">): SandboxItem {
    const item = { ...s, id: this.nextId++, modified: new Date().toISOString() };
    this.items.set(item.id, item);
    return item;
  }

  async start(): Promise<string> {
    const server = createServer((req, res) => {
      this.handle(req, res).catch((e: unknown) => {
        if (e instanceof HttpError)
          return this.json(res, e.status, { code: e.code, message: e.message, data: { status: e.status } });
        this.json(res, 500, { code: "internal_error", message: String(e), data: { status: 500 } });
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

  private json(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { "Content-Type": "application/json; charset=UTF-8" });
    res.end(JSON.stringify(body));
  }

  private authed(req: IncomingMessage): boolean {
    const h = req.headers.authorization;
    if (!h) return false;
    const [scheme, b64] = h.split(" ");
    if (scheme !== "Basic" || !b64)
      throw new HttpError(401, "rest_not_logged_in", "You are not currently logged in.");
    const decoded = Buffer.from(b64, "base64").toString("utf8");
    const i = decoded.indexOf(":");
    const user = decoded.slice(0, i);
    // WordPress strips everything but letters and digits from application passwords.
    const pass = decoded.slice(i + 1).replace(/[^a-z\d]/gi, "");
    if (user !== this.username || pass !== this.applicationPassword.replace(/[^a-z\d]/gi, "")) {
      throw new HttpError(
        401,
        "incorrect_password",
        "The provided password is an invalid application password.",
      );
    }
    return true;
  }

  private linkOf(item: SandboxItem) {
    return item.status === "publish" ? `${this.origin}/${item.slug}/` : `${this.origin}/?p=${item.id}`;
  }

  private rest(item: SandboxItem, edit: boolean) {
    return {
      id: item.id,
      date: item.modified,
      modified: item.modified,
      slug: item.slug,
      status: item.status,
      type: item.type,
      link: this.linkOf(item),
      title: edit ? { raw: item.title, rendered: item.title } : { rendered: item.title },
      content: edit
        ? { raw: item.content, rendered: item.content, protected: false }
        : { rendered: item.content, protected: false },
    };
  }

  private seoOf(id: number): Seo {
    return this.seo.get(id) ?? { title: "", description: "", schema: null };
  }

  private writeSeo(id: number, patch: Partial<Seo>) {
    this.seo.set(id, { ...this.seoOf(id), ...patch });
  }

  private record(action: string, objectId: number) {
    this.log.push({ id: this.log.length + 1, action, object_id: objectId, date: new Date().toISOString() });
  }

  private previewToken(postId: number, draftId?: string) {
    const token = randomUUID().replace(/-/g, "");
    this.previews.set(token, { postId, draftId });
    return token;
  }

  private item(id: number): SandboxItem {
    const item = this.items.get(id);
    if (!item) throw new HttpError(404, "rest_post_invalid_id", "Invalid post ID.");
    return item;
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    const method = req.method ?? "GET";

    const core = url.pathname.match(/^\/wp-json\/wp\/v2\/(posts|pages)(?:\/(\d+))?\/?$/);
    if (core)
      return this.json(
        res,
        ...this.coreRoute(req, method, core[1] === "pages" ? "page" : "post", core[2], url, body),
      );
    const helper = url.pathname.match(/^\/wp-json\/autopilot\/v1\/(.+?)\/?$/);
    if (helper) {
      if (!this.authed(req))
        throw new HttpError(401, "rest_forbidden", "Sorry, you are not allowed to do that.");
      return this.json(res, ...this.helperRoute(method, helper[1]!, body));
    }
    if (url.pathname.startsWith("/wp-json/"))
      throw new HttpError(404, "rest_no_route", "No route was found matching the URL and request method.");
    return this.publicSite(url, res);
  }

  private coreRoute(
    req: IncomingMessage,
    method: string,
    type: "post" | "page",
    idPart: string | undefined,
    url: URL,
    body: Record<string, unknown>,
  ): [number, unknown] {
    const authed = this.authed(req);
    const edit = url.searchParams.get("context") === "edit";
    if (edit && !authed)
      throw new HttpError(
        401,
        "rest_forbidden_context",
        "Sorry, you are not allowed to edit posts in this post type.",
      );
    if (method === "GET" && !idPart) {
      const statuses = (url.searchParams.get("status") ?? "publish").split(",");
      if (!authed && statuses.some((s) => s !== "publish"))
        throw new HttpError(400, "rest_invalid_param", "Invalid parameter(s): status");
      const slug = url.searchParams.get("slug");
      const perPage = Number(url.searchParams.get("per_page") ?? "10");
      const list = [...this.items.values()]
        .filter((i) => i.type === type && statuses.includes(i.status) && (!slug || i.slug === slug))
        .slice(0, perPage);
      return [200, list.map((i) => this.rest(i, edit))];
    }
    if (method === "GET") {
      const item = this.item(Number(idPart));
      if (item.type !== type || (item.status !== "publish" && !authed))
        throw new HttpError(404, "rest_post_invalid_id", "Invalid post ID.");
      return [200, this.rest(item, edit)];
    }
    if (!authed)
      throw new HttpError(
        401,
        idPart ? "rest_cannot_edit" : "rest_cannot_create",
        "Sorry, you are not allowed to do that.",
      );
    const status = body.status as Status | undefined;
    if (method === "POST" && !idPart) {
      const item = this.addItem({
        type,
        slug: String(body.slug ?? ""),
        title: String(body.title ?? ""),
        content: String(body.content ?? ""),
        status: status ?? "draft",
      });
      return [201, this.rest(item, true)];
    }
    if (["POST", "PUT", "PATCH"].includes(method)) {
      const item = this.item(Number(idPart));
      if (typeof body.title === "string") item.title = body.title;
      if (typeof body.content === "string") item.content = body.content;
      if (typeof body.slug === "string") item.slug = body.slug;
      if (status) item.status = status;
      item.modified = new Date().toISOString();
      return [200, this.rest(item, true)];
    }
    throw new HttpError(404, "rest_no_route", "No route was found matching the URL and request method.");
  }

  private helperRoute(method: string, route: string, body: Record<string, unknown>): [number, unknown] {
    const [head, idPart, tail] = route.split("/");
    if (head === "status" && method === "GET")
      return [200, { plugin: "autopilot-helper", version: "1.0.0", can_edit_pages: true }];
    if (head === "seo" && idPart) {
      const id = this.item(Number(idPart)).id;
      if (method === "POST") {
        const patch: Partial<Seo> = {};
        if (typeof body.title === "string") patch.title = body.title;
        if (typeof body.description === "string") patch.description = body.description;
        if ("schema" in body) patch.schema = body.schema ?? null;
        this.writeSeo(id, patch);
        this.record("seo_update", id);
      }
      return [200, { post_id: id, ...this.seoOf(id) }];
    }
    if (head === "preview" && idPart && method === "POST") {
      const item = this.item(Number(idPart));
      const token = this.previewToken(item.id);
      const base =
        item.status === "publish" ? this.linkOf(item) : `${this.origin}/?p=${item.id}&preview=true`;
      return [
        200,
        {
          post_id: item.id,
          preview_url: `${base}${base.includes("?") ? "&" : "?"}autopilot_preview=${token}`,
        },
      ];
    }
    if (head === "drafts" && !idPart && method === "POST") {
      const item = this.item(Number(body.post_id));
      const d: PendingDraft = { id: randomUUID(), post_id: item.id, created: new Date().toISOString() };
      if (typeof body.title === "string") d.title = body.title;
      if (typeof body.content === "string") d.content = body.content;
      if (body.seo && typeof body.seo === "object") d.seo = body.seo as Partial<Seo>;
      this.drafts.set(d.id, d);
      this.record("draft_create", item.id);
      const token = this.previewToken(item.id, d.id);
      return [
        201,
        { ...d, status: "pending", preview_url: `${this.linkOf(item)}?autopilot_preview=${token}` },
      ];
    }
    if (head === "drafts" && idPart) {
      const d = this.drafts.get(idPart);
      if (!d) throw new HttpError(404, "autopilot_no_draft", "No pending change has that id.");
      if (method === "GET") return [200, { ...d, status: "pending" }];
      if (method === "DELETE") {
        this.drafts.delete(idPart);
        this.record("draft_discard", d.post_id);
        return [200, { deleted: true, id: d.id }];
      }
      if (method === "POST" && tail === "apply") {
        const item = this.item(d.post_id);
        if (d.title !== undefined) item.title = d.title;
        if (d.content !== undefined) item.content = d.content;
        if (d.seo) this.writeSeo(item.id, d.seo);
        item.modified = new Date().toISOString();
        this.drafts.delete(d.id);
        this.record("draft_apply", item.id);
        return [200, { id: d.id, post_id: item.id, applied: true, link: this.linkOf(item) }];
      }
    }
    if (head === "redirects" && !idPart) {
      if (method === "GET") return [200, this.redirects.map((r) => ({ ...r, status_code: 301 }))];
      if (method === "POST") {
        const from = String(body.from ?? "");
        if (!from.startsWith("/"))
          throw new HttpError(400, "rest_invalid_param", "Invalid parameter(s): from");
        const r: Redirect = {
          id: this.redirects.length + 1,
          from,
          to: String(body.to ?? ""),
          active: body.active === true,
        };
        this.redirects.push(r);
        this.record("redirect_create", r.id);
        return [201, { ...r, status_code: 301 }];
      }
    }
    if (head === "redirects" && idPart) {
      const i = this.redirects.findIndex((r) => r.id === Number(idPart));
      if (i < 0) throw new HttpError(404, "autopilot_no_redirect", "No redirect has that id.");
      const r = this.redirects[i]!;
      if (method === "POST") {
        if (typeof body.active === "boolean") r.active = body.active;
        this.record("redirect_update", r.id);
        return [200, { ...r, status_code: 301 }];
      }
      if (method === "DELETE") {
        this.redirects.splice(i, 1);
        this.record("redirect_delete", r.id);
        return [200, { deleted: true, previous: { ...r, status_code: 301 } }];
      }
    }
    if (head === "log" && method === "GET") return [200, this.log];
    throw new HttpError(404, "rest_no_route", "No route was found matching the URL and request method.");
  }

  private publicSite(url: URL, res: ServerResponse) {
    const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
    const redirect = this.redirects.find((r) => r.active && (r.from === url.pathname || r.from === path));
    if (redirect) {
      res.writeHead(301, { Location: new URL(redirect.to, this.origin).toString() });
      return res.end();
    }
    const byId = url.searchParams.get("p") ?? url.searchParams.get("page_id");
    const slug = path.replace(/^\/|\/$/g, "");
    const item = byId
      ? this.items.get(Number(byId))
      : [...this.items.values()].find((i) => i.slug === slug && slug !== "");
    if (!item) {
      if (path === "/")
        return this.page(
          res,
          200,
          "Home",
          "",
          null,
          `<ul>${[...this.items.values()]
            .filter((i) => i.status === "publish")
            .map((i) => `<li><a href="/${i.slug}/">${esc(i.title)}</a></li>`)
            .join("")}</ul>`,
        );
      return this.page(res, 404, "Page not found", "", null, "<p>Nothing was found at this address.</p>");
    }
    const token = url.searchParams.get("autopilot_preview");
    const grant = token ? this.previews.get(token) : undefined;
    const preview = grant?.postId === item.id;
    if (item.status !== "publish" && !preview)
      return this.page(res, 404, "Page not found", "", null, "<p>Nothing was found at this address.</p>");
    const pending = preview && grant?.draftId ? this.drafts.get(grant.draftId) : undefined;
    const title = pending?.title ?? item.title;
    const content = pending?.content ?? item.content;
    const seo = { ...this.seoOf(item.id), ...(pending?.seo ?? {}) };
    return this.page(
      res,
      200,
      seo.title || title,
      seo.description,
      seo.schema,
      `<h1>${esc(title)}</h1><div class="entry-content">${content}</div>`,
    );
  }

  private page(
    res: ServerResponse,
    status: number,
    title: string,
    description: string,
    schema: unknown,
    body: string,
  ) {
    const head = [
      `<meta charset="utf-8">`,
      `<title>${esc(title)}</title>`,
      description ? `<meta name="description" content="${esc(description)}">` : "",
      schema
        ? `<script type="application/ld+json">${JSON.stringify(schema).replace(/</g, "\\u003c")}</script>`
        : "",
    ].join("");
    res.writeHead(status, { "Content-Type": "text/html; charset=UTF-8" });
    res.end(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`);
  }
}
