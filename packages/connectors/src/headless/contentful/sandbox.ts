// Local Contentful sandbox for tests. Emulates the Content Management API endpoints the connector calls,
// with CMA shapes (https://www.contentful.com/developers/docs/references/content-management-api/#/reference/entries):
// entries carry sys.version, sys.publishedVersion and sys.publishedCounter; every PUT and DELETE checks
// X-Contentful-Version and answers 409 VersionMismatch when it is stale; publishing freezes a copy of the
// fields (what the Delivery API serves). Errors use the CMA shape { sys: { type: "Error", id }, message }.
// The public site is a static build of published "blogPost" entries at /blog/<slug>; POST /hooks/rebuild
// rebuilds it.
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
import type { ContentfulEntry, ContentfulFields } from "./connector";

interface StoredEntry {
  entry: ContentfulEntry;
  publishedFields: ContentfulFields | null;
}

export interface ContentfulSandbox {
  apiBase: string;
  origin: string;
  rebuildHookUrl: string;
  entries: Map<string, StoredEntry>;
  /** Every write the API received, for header assertions. */
  writes: { method: string; path: string; version: string | undefined }[];
  rebuilds: number;
  close: () => Promise<void>;
}

const cmaError = (status: number, id: string, message: string): SandboxReply =>
  json(status, { sys: { type: "Error", id }, message, requestId: randomUUID() });

export async function startContentfulSandbox(opts: {
  token: string;
  spaceId: string;
  environmentId?: string;
  locale?: string;
  /** Published entries to start with. */
  seed: { id: string; contentType: string; fields: ContentfulFields }[];
}): Promise<ContentfulSandbox> {
  const env = opts.environmentId ?? "master";
  const locale = opts.locale ?? "en-US";
  const entries = new Map<string, StoredEntry>();
  for (const s of opts.seed) {
    entries.set(s.id, {
      entry: {
        sys: {
          id: s.id,
          type: "Entry",
          version: 2,
          publishedVersion: 1,
          publishedCounter: 1,
          contentType: { sys: { id: s.contentType, type: "Link", linkType: "ContentType" } },
        },
        fields: structuredClone(s.fields),
      },
      publishedFields: structuredClone(s.fields),
    });
  }
  let built = new Map<string, ContentfulFields>();
  const build = () => {
    built = new Map();
    for (const { entry, publishedFields } of entries.values()) {
      const slug = publishedFields?.slug?.[locale];
      if (entry.sys.contentType.sys.id === "blogPost" && publishedFields && typeof slug === "string")
        built.set(slug, publishedFields);
    }
  };
  build();

  const sandbox: ContentfulSandbox = {
    apiBase: "",
    origin: "",
    rebuildHookUrl: "",
    entries,
    writes: [],
    rebuilds: 0,
    close: async () => undefined,
  };

  const api = (req: SandboxRequest, rest: string): SandboxReply => {
    if (bearer(req) !== opts.token)
      return cmaError(
        401,
        "AccessTokenInvalid",
        "The access token you sent could not be found or is invalid.",
      );
    const version = req.headers["x-contentful-version"];
    const v = typeof version === "string" ? version : undefined;
    if (req.method !== "GET") sandbox.writes.push({ method: req.method, path: rest, version: v });
    if (rest === "" && req.method === "GET")
      return json(200, { sys: { id: env, type: "Environment" }, name: env });
    if (rest === "/entries" && req.method === "POST") {
      const ct = req.headers["x-contentful-content-type"];
      if (typeof ct !== "string")
        return cmaError(
          422,
          "InvalidEntry",
          "Validation error: the X-Contentful-Content-Type header is missing",
        );
      const id = randomUUID().replace(/-/g, "").slice(0, 22);
      const entry: ContentfulEntry = {
        sys: {
          id,
          type: "Entry",
          version: 1,
          publishedCounter: 0,
          contentType: { sys: { id: ct, type: "Link", linkType: "ContentType" } },
        },
        fields: (req.body as { fields: ContentfulFields }).fields,
      };
      entries.set(id, { entry, publishedFields: null });
      return json(201, entry);
    }
    const m = /^\/entries\/([^/]+)(\/published)?$/.exec(rest);
    const stored = m ? entries.get(m[1]!) : undefined;
    if (!m || !stored) return cmaError(404, "NotFound", "The resource could not be found.");
    const { entry } = stored;
    if (req.method === "GET" && !m[2]) return json(200, entry);
    if (req.method === "GET") return cmaError(405, "MethodNotAllowed", "Method not allowed");
    if (v === undefined)
      return cmaError(400, "BadRequest", "The X-Contentful-Version header is required for this request.");
    if (Number(v) !== entry.sys.version)
      return cmaError(
        409,
        "VersionMismatch",
        "Version mismatch error. The version you specified was incorrect. This may be due to someone else editing the content.",
      );
    if (req.method === "PUT" && !m[2]) {
      entry.fields = (req.body as { fields: ContentfulFields }).fields;
      entry.sys.version += 1;
      return json(200, entry);
    }
    if (req.method === "PUT") {
      stored.publishedFields = structuredClone(entry.fields);
      entry.sys.publishedVersion = entry.sys.version;
      entry.sys.publishedCounter = (entry.sys.publishedCounter ?? 0) + 1;
      entry.sys.version += 1;
      return json(200, entry);
    }
    if (req.method === "DELETE") {
      if (!stored.publishedFields) return cmaError(400, "BadRequest", "Not published");
      stored.publishedFields = null;
      delete entry.sys.publishedVersion;
      entry.sys.version += 1;
      return json(200, entry);
    }
    return cmaError(405, "MethodNotAllowed", "Method not allowed");
  };

  const prefix = `/spaces/${opts.spaceId}/environments/${env}`;
  const server = await startSandbox((req) => {
    if (req.path.startsWith("/spaces/"))
      return req.path.startsWith(prefix)
        ? api(req, req.path.slice(prefix.length))
        : cmaError(404, "NotFound", "The resource could not be found.");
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
    const text = (k: string) => (typeof f[k]?.[locale] === "string" ? (f[k]![locale] as string) : "");
    return html(
      200,
      renderPost({ title: text("title"), body: text("body"), description: text("description") || undefined }),
    );
  });
  sandbox.apiBase = server.origin;
  sandbox.origin = server.origin;
  sandbox.rebuildHookUrl = `${server.origin}/hooks/rebuild`;
  sandbox.close = server.close;
  return sandbox;
}
