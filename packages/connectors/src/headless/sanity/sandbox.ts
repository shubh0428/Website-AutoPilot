// Local Sanity sandbox for tests. Emulates the HTTP API endpoints the connector calls, with Sanity's
// request and response shapes (https://www.sanity.io/docs/http-api):
// - GET  /{v}/data/doc/{dataset}/{ids}   -> { documents: [...], omitted: [{ id, reason }] }
// - POST /{v}/data/mutate/{dataset}      -> { transactionId, results: [{ id, operation }] }, all or nothing
// - GET  /{v}/data/query/{dataset}       -> { query, result, ms } (only count(*) is understood)
// Drafts are documents with the "drafts." id prefix. The public site is a static build of published
// documents of type "post" at /blog/<slug>; POST /hooks/rebuild rebuilds it, like a Vercel deploy hook.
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
import type { SanityDocument, SanityMutation } from "./connector";

export interface SanitySandbox {
  apiBase: string;
  origin: string;
  rebuildHookUrl: string;
  docs: Map<string, SanityDocument>;
  rebuilds: number;
  close: () => Promise<void>;
}

const err = (status: number, description: string, type = "mutationError"): SandboxReply =>
  json(status, { error: { description, type } });

export async function startSanitySandbox(opts: {
  token: string;
  dataset: string;
  seed: SanityDocument[];
}): Promise<SanitySandbox> {
  const now = () => new Date().toISOString();
  const stamp = (d: SanityDocument, created?: string): SanityDocument => ({
    ...d,
    _rev: randomUUID().slice(0, 22),
    _createdAt: created ?? now(),
    _updatedAt: now(),
  });
  const docs = new Map<string, SanityDocument>(opts.seed.map((d) => [d._id, stamp(d)]));
  let built = new Map<string, SanityDocument>();
  const build = () => {
    built = new Map();
    for (const d of docs.values()) {
      const slug =
        typeof d.slug === "object" && d.slug && "current" in d.slug ? String(d.slug.current) : undefined;
      if (d._type === "post" && !d._id.startsWith("drafts.") && slug) built.set(slug, d);
    }
  };
  build();

  const apply = (
    m: SanityMutation,
    next: Map<string, SanityDocument>,
  ): { id: string; operation: string } | SandboxReply => {
    if ("create" in m) {
      if (next.has(m.create._id)) return err(409, `Document by ID "${m.create._id}" already exists`);
      next.set(m.create._id, stamp(m.create));
      return { id: m.create._id, operation: "create" };
    }
    if ("createOrReplace" in m) {
      const prev = next.get(m.createOrReplace._id);
      next.set(m.createOrReplace._id, stamp(m.createOrReplace, prev?._createdAt));
      return { id: m.createOrReplace._id, operation: prev ? "update" : "create" };
    }
    if ("createIfNotExists" in m) {
      if (!next.has(m.createIfNotExists._id)) next.set(m.createIfNotExists._id, stamp(m.createIfNotExists));
      return { id: m.createIfNotExists._id, operation: "create" };
    }
    if ("patch" in m) {
      const prev = next.get(m.patch.id);
      if (!prev) return err(404, `Document "${m.patch.id}" not found`);
      if (m.patch.ifRevisionID && m.patch.ifRevisionID !== prev._rev)
        return err(409, `Document "${m.patch.id}" has unexpected revision ID`);
      next.set(m.patch.id, stamp({ ...prev, ...m.patch.set }, prev._createdAt));
      return { id: m.patch.id, operation: "update" };
    }
    next.delete(m.delete.id);
    return { id: m.delete.id, operation: "delete" };
  };

  const api = (req: SandboxRequest): SandboxReply => {
    if (bearer(req) !== opts.token)
      return json(401, { error: "Unauthorized", message: "Session not found", statusCode: 401 });
    const m = /^\/v[\d-]+\/data\/(doc|mutate|query)\/([^/]+)(?:\/(.+))?$/.exec(req.path);
    if (!m) return json(404, { error: "Not Found", statusCode: 404 });
    const [, op, dataset, rest] = m;
    if (dataset !== opts.dataset)
      return json(404, { error: "Not Found", message: "Dataset not found", statusCode: 404 });
    if (op === "doc" && req.method === "GET") {
      const ids = (rest ?? "").split(",");
      return json(200, {
        documents: ids.flatMap((id) => (docs.has(id) ? [docs.get(id)] : [])),
        omitted: ids.filter((id) => !docs.has(id)).map((id) => ({ id, reason: "existence" })),
      });
    }
    if (op === "query" && req.method === "GET") {
      const q = req.query.get("query");
      if (q !== "count(*)") return err(400, "The sandbox only understands count(*)", "queryParseError");
      return json(200, { query: q, result: docs.size, ms: 1 });
    }
    if (op === "mutate" && req.method === "POST") {
      const body = req.body as { mutations?: SanityMutation[] };
      const next = new Map(docs);
      const results: { id: string; operation: string }[] = [];
      for (const mut of body.mutations ?? []) {
        const r = apply(mut, next);
        if ("status" in r) return r;
        results.push(r);
      }
      docs.clear();
      for (const [k, v] of next) docs.set(k, v);
      return json(200, { transactionId: randomUUID(), results });
    }
    return json(405, { error: "Method Not Allowed", statusCode: 405 });
  };

  const sandbox: SanitySandbox = {
    apiBase: "",
    origin: "",
    rebuildHookUrl: "",
    docs,
    rebuilds: 0,
    close: async () => undefined,
  };
  const server = await startSandbox((req) => {
    if (req.path.startsWith("/v")) return api(req);
    if (req.path === "/hooks/rebuild" && req.method === "POST") {
      build();
      sandbox.rebuilds += 1;
      return json(201, { job: { id: randomUUID(), state: "PENDING" } });
    }
    const slug = /^\/blog\/([^/]+)$/.exec(req.path)?.[1];
    const post = slug ? built.get(slug) : undefined;
    if (!post)
      return req.path === "/"
        ? html(200, "<!doctype html><html><head><title>Blog</title></head><body><h1>Blog</h1></body></html>")
        : notFoundPage();
    return html(
      200,
      renderPost({
        title: String(post.title ?? ""),
        body: String(post.body ?? ""),
        description: typeof post.description === "string" ? post.description : undefined,
      }),
    );
  });
  sandbox.apiBase = server.origin;
  sandbox.origin = server.origin;
  sandbox.rebuildHookUrl = `${server.origin}/hooks/rebuild`;
  sandbox.close = server.close;
  return sandbox;
}
