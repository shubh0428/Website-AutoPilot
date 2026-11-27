// Local Strapi sandbox for tests, in Strapi 5 or Strapi 4 mode, with Draft & Publish enabled. Emulates the
// REST endpoints the connector calls with each version's shapes:
// - Strapi 5 (https://docs.strapi.io/cms/api/rest/status): flat entries with documentId; GET, PUT and
//   POST take ?status=draft, PUT or POST without it publishes (writes the draft, then copies it to the
//   published version); PUT with empty data publishes the draft as it is; DELETE removes the document.
// - Strapi 4 (https://docs-v4.strapi.io/dev-docs/api/rest): { id, attributes } entries; one row per entry,
//   publishedAt null means draft; ?publicationState=preview also returns drafts; POST without publishedAt
//   publishes immediately.
// Errors use { data: null, error: { status, name, message, details } }. The public site is a static build
// of published "articles" at /blog/<slug>; POST /hooks/rebuild rebuilds it.
import { randomUUID } from "node:crypto";
import {
  bearer,
  json,
  notFoundPage,
  html,
  renderPost,
  startSandbox,
  type SandboxReply,
  type SandboxRequest,
} from "../sandbox-kit";
import type { StrapiVersion } from "./connector";

type Fields = Record<string, unknown>;

/** One entry. Strapi 4 uses only `draft` (with publishedAt inside); Strapi 5 keeps both versions. */
interface StoredDoc {
  id: number;
  documentId: string;
  createdAt: string;
  draft: Fields;
  draftUpdatedAt: string;
  published: Fields | null;
  publishedUpdatedAt: string | null;
  publishedAt: string | null;
}

export interface StrapiSandbox {
  apiBase: string;
  origin: string;
  rebuildHookUrl: string;
  collections: Map<string, Map<string, StoredDoc>>;
  rebuilds: number;
  close: () => Promise<void>;
}

const strapiError = (status: number, name: string, message: string): SandboxReply =>
  json(status, { data: null, error: { status, name, message, details: {} } });

export async function startStrapiSandbox(opts: {
  token: string;
  version: StrapiVersion;
  /** Published entries per plural API id. v4 entries are addressed by `id`, v5 by `documentId`. */
  seed: Record<string, { id: number; documentId: string; fields: Fields }[]>;
}): Promise<StrapiSandbox> {
  let seq = 100;
  let clock = Date.now();
  const now = () => new Date((clock += 1)).toISOString(); // strictly increasing, like real writes
  const collections = new Map<string, Map<string, StoredDoc>>();
  for (const [type, docs] of Object.entries(opts.seed)) {
    const m = new Map<string, StoredDoc>();
    for (const d of docs) {
      const t = now();
      m.set(opts.version === 5 ? d.documentId : String(d.id), {
        id: d.id,
        documentId: d.documentId,
        createdAt: t,
        draft: { ...d.fields },
        draftUpdatedAt: t,
        published: { ...d.fields },
        publishedUpdatedAt: t,
        publishedAt: t,
      });
    }
    collections.set(type, m);
  }

  const v5 = (d: StoredDoc, status: "draft" | "published"): Fields =>
    status === "draft"
      ? {
          id: d.id,
          documentId: d.documentId,
          ...d.draft,
          createdAt: d.createdAt,
          updatedAt: d.draftUpdatedAt,
          publishedAt: null,
          locale: "en",
        }
      : {
          id: d.id + 1,
          documentId: d.documentId,
          ...d.published,
          createdAt: d.createdAt,
          updatedAt: d.publishedUpdatedAt,
          publishedAt: d.publishedAt,
          locale: "en",
        };
  const v4 = (d: StoredDoc): Fields => ({
    id: d.id,
    attributes: {
      ...d.draft,
      createdAt: d.createdAt,
      updatedAt: d.draftUpdatedAt,
      publishedAt: d.publishedAt,
    },
  });
  const publishV5 = (d: StoredDoc) => {
    d.published = { ...d.draft };
    d.publishedUpdatedAt = now();
    d.publishedAt = d.publishedUpdatedAt;
  };

  let built = new Map<string, Fields>();
  const build = () => {
    built = new Map();
    for (const d of collections.get("articles")?.values() ?? []) {
      const live = opts.version === 5 ? d.published : d.publishedAt ? d.draft : null;
      if (live && typeof live.slug === "string") built.set(live.slug, live);
    }
  };
  build();

  const api = (req: SandboxRequest): SandboxReply => {
    if (bearer(req) !== opts.token)
      return strapiError(401, "UnauthorizedError", "Missing or invalid credentials");
    const m = /^\/api\/([^/]+)(?:\/([^/]+))?$/.exec(req.path);
    const docs = m ? collections.get(m[1]!) : undefined;
    if (!m || !docs) return strapiError(404, "NotFoundError", "Not Found");
    const key = m[2];
    const data = ((req.body as { data?: Fields } | undefined)?.data ?? {}) as Fields;
    const status = req.query.get("status") === "draft" ? "draft" : "published";
    const preview = req.query.get("publicationState") === "preview";
    if (!key) {
      if (req.method === "GET") {
        const all = [...docs.values()];
        const rows =
          opts.version === 5
            ? all.filter((d) => status === "draft" || d.published).map((d) => v5(d, status))
            : all.filter((d) => preview || d.publishedAt).map(v4);
        const pageSize = Number(req.query.get("pagination[pageSize]") ?? 25);
        return json(200, {
          data: rows.slice(0, pageSize),
          meta: {
            pagination: {
              page: 1,
              pageSize,
              pageCount: Math.ceil(rows.length / pageSize),
              total: rows.length,
            },
          },
        });
      }
      if (req.method === "POST") {
        const t = now();
        const d: StoredDoc = {
          id: (seq += 2),
          documentId: randomUUID().replace(/-/g, "").slice(0, 24),
          createdAt: t,
          draft: {},
          draftUpdatedAt: t,
          published: null,
          publishedUpdatedAt: null,
          publishedAt: null,
        };
        if (opts.version === 5) {
          d.draft = { ...data };
          if (status === "published") publishV5(d);
          docs.set(d.documentId, d);
          return json(201, { data: v5(d, status), meta: {} });
        }
        const { publishedAt, ...rest } = data;
        d.draft = rest;
        d.publishedAt = publishedAt === undefined ? t : (publishedAt as string | null);
        docs.set(String(d.id), d);
        return json(200, { data: v4(d), meta: {} });
      }
      return strapiError(405, "MethodNotAllowedError", "Method Not Allowed");
    }
    const d = docs.get(key);
    if (!d) return strapiError(404, "NotFoundError", "Not Found");
    if (opts.version === 5) {
      if (req.method === "GET")
        return status === "published" && !d.published
          ? strapiError(404, "NotFoundError", "Not Found")
          : json(200, { data: v5(d, status), meta: {} });
      if (req.method === "PUT") {
        if (Object.keys(data).length) {
          d.draft = { ...d.draft, ...data };
          d.draftUpdatedAt = now();
        }
        if (status === "published") publishV5(d);
        return json(200, { data: v5(d, status), meta: {} });
      }
      if (req.method === "DELETE") {
        docs.delete(key);
        return { status: 204 };
      }
    } else {
      if (req.method === "GET")
        return preview || d.publishedAt
          ? json(200, { data: v4(d), meta: {} })
          : strapiError(404, "NotFoundError", "Not Found");
      if (req.method === "PUT") {
        const { publishedAt, ...rest } = data;
        d.draft = { ...d.draft, ...rest };
        if (publishedAt !== undefined) d.publishedAt = publishedAt as string | null;
        d.draftUpdatedAt = now();
        return json(200, { data: v4(d), meta: {} });
      }
      if (req.method === "DELETE") {
        docs.delete(key);
        return json(200, { data: v4(d), meta: {} });
      }
    }
    return strapiError(405, "MethodNotAllowedError", "Method Not Allowed");
  };

  const sandbox: StrapiSandbox = {
    apiBase: "",
    origin: "",
    rebuildHookUrl: "",
    collections,
    rebuilds: 0,
    close: async () => undefined,
  };
  const server = await startSandbox((req) => {
    if (req.path.startsWith("/api/")) return api(req);
    if (req.path === "/hooks/rebuild" && req.method === "POST") {
      build();
      sandbox.rebuilds += 1;
      return json(201, { job: { id: randomUUID(), state: "PENDING" } });
    }
    const slug = /^\/blog\/([^/]+)$/.exec(req.path)?.[1];
    const f = slug ? built.get(slug) : undefined;
    if (!f)
      return req.path === "/"
        ? html(200, "<!doctype html><html><head><title>Blog</title></head><body><h1>Blog</h1></body></html>")
        : notFoundPage();
    return html(
      200,
      renderPost({
        title: String(f.title ?? ""),
        body: String(f.body ?? ""),
        description: typeof f.description === "string" ? f.description : undefined,
      }),
    );
  });
  sandbox.apiBase = server.origin;
  sandbox.origin = server.origin;
  sandbox.rebuildHookUrl = `${server.origin}/hooks/rebuild`;
  sandbox.close = server.close;
  return sandbox;
}
