// Local Webflow sandbox for tests. Emulates the Data API v2 endpoints the connector calls, with Webflow's
// shapes (https://developers.webflow.com/data/reference): every CMS item and page has a staged version
// (what the Designer and the API edit) and a live version (what visitors see). Staged edits reach live
// only through item publish (POST /collections/{id}/items/publish) or site publish
// (POST /sites/{id}/publish, which also skips items marked isDraft). Errors use
// { code, message, externalReference, details }. The same server is the live site: static pages at
// /{slug} (home at /) with the live SEO title and meta description, and CMS item pages at
// /{collection slug}/{item slug}. The API lives under /v2.
import { randomBytes } from "node:crypto";
import {
  bearer,
  escapeHtml,
  json,
  html,
  notFoundPage,
  startSandbox,
  type SandboxReply,
  type SandboxRequest,
} from "../headless/sandbox-kit";
import type { WebflowItem, WebflowPage } from "./connector";

type Seo = { title: string | null; description: string | null };

interface StoredPage {
  id: string;
  slug: string;
  title: string;
  body: string;
  staged: Seo;
  live: Seo;
  lastUpdated: string;
}

interface StoredCollection {
  id: string;
  slug: string;
  displayName: string;
  singularName: string;
  staged: Map<string, WebflowItem>;
  live: Map<string, WebflowItem>;
}

export interface WebflowSandbox {
  apiBase: string;
  origin: string;
  siteId: string;
  customDomainId: string;
  collections: Map<string, StoredCollection>;
  pages: Map<string, StoredPage>;
  sitePublishes: number;
  close: () => Promise<void>;
}

const webflowId = () => randomBytes(12).toString("hex");
const wfError = (status: number, code: string, message: string): SandboxReply =>
  json(status, { code, message, externalReference: null, details: [] });

export async function startWebflowSandbox(opts: {
  token: string;
  siteId: string;
  pages: {
    id: string;
    slug: string;
    title: string;
    body: string;
    seo: { title: string; description: string };
  }[];
  collections: {
    id: string;
    slug: string;
    displayName: string;
    singularName: string;
    items: { id: string; fieldData: Record<string, unknown> & { name: string; slug: string } }[];
  }[];
}): Promise<WebflowSandbox> {
  const now = () => new Date().toISOString();
  const customDomainId = webflowId();
  const pages = new Map<string, StoredPage>(
    opts.pages.map((p) => [
      p.id,
      {
        id: p.id,
        slug: p.slug,
        title: p.title,
        body: p.body,
        staged: { ...p.seo },
        live: { ...p.seo },
        lastUpdated: now(),
      },
    ]),
  );
  const collections = new Map<string, StoredCollection>();
  for (const c of opts.collections) {
    const staged = new Map<string, WebflowItem>();
    for (const i of c.items)
      staged.set(i.id, {
        id: i.id,
        cmsLocaleId: "loc1",
        lastPublished: now(),
        lastUpdated: now(),
        createdOn: now(),
        isArchived: false,
        isDraft: false,
        fieldData: { ...i.fieldData },
      });
    collections.set(c.id, {
      id: c.id,
      slug: c.slug,
      displayName: c.displayName,
      singularName: c.singularName,
      staged,
      live: new Map([...staged].map(([k, v]) => [k, structuredClone(v)])),
    });
  }
  const sandbox: WebflowSandbox = {
    apiBase: "",
    origin: "",
    siteId: opts.siteId,
    customDomainId,
    collections,
    pages,
    sitePublishes: 0,
    close: async () => undefined,
  };

  const pageJson = (p: StoredPage): WebflowPage & Record<string, unknown> => ({
    id: p.id,
    siteId: opts.siteId,
    title: p.title,
    slug: p.slug,
    parentId: null,
    collectionId: null,
    createdOn: p.lastUpdated,
    lastUpdated: p.lastUpdated,
    archived: false,
    draft: false,
    canBranch: true,
    isMembersOnly: false,
    seo: { ...p.staged },
    openGraph: { title: null, titleCopied: true, description: null, descriptionCopied: true },
    localeId: null,
    publishedPath: p.slug ? `/${p.slug}` : "/",
  });
  const publishItem = (c: StoredCollection, item: WebflowItem) => {
    item.lastPublished = now();
    c.live.set(item.id, structuredClone(item));
  };

  const api = (req: SandboxRequest, path: string): SandboxReply => {
    if (bearer(req) !== opts.token) return wfError(401, "not_authorized", "Request not authorized");
    const body = (req.body ?? {}) as Record<string, unknown>;
    let m: RegExpExecArray | null;
    if ((m = /^\/sites\/([^/]+)(\/custom_domains|\/publish)?$/.exec(path))) {
      if (m[1] !== opts.siteId) return wfError(404, "resource_not_found", "Requested resource not found");
      if (!m[2] && req.method === "GET") {
        return json(200, {
          id: opts.siteId,
          workspaceId: "ws1",
          displayName: "Studio Nord",
          shortName: "studio-nord",
          previewUrl: null,
          timeZone: "Europe/London",
          createdOn: now(),
          lastUpdated: now(),
          lastPublished: now(),
          customDomains: [{ id: customDomainId, url: "studionord.example" }],
          locales: null,
        });
      }
      if (m[2] === "/custom_domains" && req.method === "GET")
        return json(200, {
          customDomains: [{ id: customDomainId, url: "studionord.example", lastPublished: now() }],
        });
      if (m[2] === "/publish" && req.method === "POST") {
        const domains = Array.isArray(body.customDomains) ? (body.customDomains as string[]) : [];
        if (!domains.length && body.publishToWebflowSubdomain !== true)
          return wfError(
            400,
            "validation_error",
            "Validation Error: choose at least one domain to publish to",
          );
        if (domains.some((d) => d !== customDomainId))
          return wfError(400, "validation_error", "Validation Error: unknown custom domain");
        for (const p of pages.values()) p.live = { ...p.staged };
        for (const c of collections.values())
          for (const item of c.staged.values()) if (!item.isDraft && !item.isArchived) publishItem(c, item);
        sandbox.sitePublishes += 1;
        return json(202, {
          customDomains: domains.map((id) => ({ id, url: "studionord.example" })),
          publishToWebflowSubdomain: body.publishToWebflowSubdomain === true,
        });
      }
    }
    if ((m = /^\/pages\/([^/]+)$/.exec(path))) {
      const p = pages.get(m[1]!);
      if (!p) return wfError(404, "resource_not_found", "Requested resource not found");
      if (req.method === "GET") return json(200, pageJson(p));
      if (req.method === "PUT") {
        const seo = body.seo as Partial<Seo> | undefined;
        if (typeof body.title === "string") p.title = body.title;
        if (seo)
          p.staged = {
            title: seo.title !== undefined ? seo.title : p.staged.title,
            description: seo.description !== undefined ? seo.description : p.staged.description,
          };
        p.lastUpdated = now();
        return json(200, pageJson(p));
      }
    }
    if ((m = /^\/collections\/([^/]+)(?:\/items(?:\/(publish|[^/]+))?(\/live)?)?$/.exec(path))) {
      const c = collections.get(m[1]!);
      if (!c) return wfError(404, "resource_not_found", "Requested resource not found");
      const [, , itemPart, live] = m;
      if (path === `/collections/${c.id}` && req.method === "GET")
        return json(200, {
          id: c.id,
          displayName: c.displayName,
          singularName: c.singularName,
          slug: c.slug,
          createdOn: now(),
          lastUpdated: now(),
          fields: [],
        });
      if (!itemPart && req.method === "POST") {
        const fieldData = (body.fieldData ?? {}) as Record<string, unknown>;
        if (typeof fieldData.name !== "string" || typeof fieldData.slug !== "string")
          return wfError(400, "validation_error", "Validation Error: name and slug are required");
        const item: WebflowItem = {
          id: webflowId(),
          cmsLocaleId: "loc1",
          lastPublished: null,
          lastUpdated: now(),
          createdOn: now(),
          isArchived: body.isArchived === true,
          isDraft: body.isDraft === true,
          fieldData,
        };
        c.staged.set(item.id, item);
        return json(202, item);
      }
      if (itemPart === "publish" && req.method === "POST") {
        const ids = Array.isArray(body.itemIds) ? (body.itemIds as string[]) : [];
        const errors: string[] = [];
        for (const id of ids) {
          const item = c.staged.get(id);
          if (!item) errors.push(`Item ${id} not found`);
          else if (item.isDraft) errors.push(`Item ${id} is a draft`);
          else publishItem(c, item);
        }
        return json(202, {
          publishedItemIds: ids.filter((id) => c.staged.get(id) && !c.staged.get(id)!.isDraft),
          errors,
        });
      }
      const item = itemPart ? c.staged.get(itemPart) : undefined;
      if (!item) return wfError(404, "resource_not_found", "Requested resource not found");
      if (live) {
        const liveItem = c.live.get(item.id);
        if (req.method === "GET")
          return liveItem
            ? json(200, liveItem)
            : wfError(404, "resource_not_found", "Requested resource not found");
        if (req.method === "DELETE") {
          c.live.delete(item.id);
          return { status: 204 };
        }
      } else if (req.method === "GET") {
        return json(200, item);
      } else if (req.method === "PATCH") {
        if (body.fieldData)
          item.fieldData = { ...item.fieldData, ...(body.fieldData as Record<string, unknown>) };
        if (typeof body.isDraft === "boolean") item.isDraft = body.isDraft;
        if (typeof body.isArchived === "boolean") item.isArchived = body.isArchived;
        item.lastUpdated = now();
        return json(200, item);
      }
    }
    return wfError(404, "route_not_found", "Requested route not found");
  };

  const site = (path: string): SandboxReply => {
    const slug = path.replace(/^\/+|\/+$/g, "");
    const page = [...pages.values()].find((p) => p.slug === slug);
    if (page) {
      return html(
        200,
        `<!doctype html><html><head><title>${escapeHtml(page.live.title ?? page.title)}</title><meta name="description" content="${escapeHtml(page.live.description ?? "")}"></head><body>${page.body}</body></html>`,
      );
    }
    const [collectionSlug, itemSlug, extra] = slug.split("/");
    const c = [...collections.values()].find((x) => x.slug === collectionSlug);
    const item =
      c && itemSlug && !extra ? [...c.live.values()].find((i) => i.fieldData.slug === itemSlug) : undefined;
    if (!item) return notFoundPage();
    const name = String(item.fieldData.name);
    const fields = Object.entries(item.fieldData)
      .filter(([k]) => k !== "name" && k !== "slug")
      .map(([k, v]) => `<div class="${escapeHtml(k)}">${String(v)}</div>`)
      .join("");
    return html(
      200,
      `<!doctype html><html><head><title>${escapeHtml(name)}</title></head><body><article><h1>${escapeHtml(name)}</h1>${fields}</article></body></html>`,
    );
  };

  const server = await startSandbox((req) =>
    req.path.startsWith("/v2/") ? api(req, req.path.slice(3)) : site(req.path),
  );
  sandbox.apiBase = `${server.origin}/v2`;
  sandbox.origin = server.origin;
  sandbox.close = server.close;
  return sandbox;
}
