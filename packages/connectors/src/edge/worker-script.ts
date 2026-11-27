// Edge layer worker (spec sections 7 and 8): a Cloudflare Worker in front of a locked builder site
// (Base44, Wix, Squarespace, Framer). It serves robots.txt, llms.txt, sitemap.xml and redirects from a
// versioned EdgeConfig, rewrites head tags on HTML pages and serves pre rendered snapshots.
//
// One source of truth: `handle()` and its helpers below run in Node (tests, sandbox) and are copied
// verbatim (Function.prototype.toString) into the generated Worker module, so what we test is what runs.
// Rules for the runtime functions: no imports, no module level constants, call each other only by
// name, and list every one of them in RUNTIME.
//
// No cloaking (spec section 29): nothing here looks at the User-Agent. Bots and humans get the same
// bytes for every path; a prerendered snapshot is served to every visitor, not only to crawlers.
import { isPrivatePath } from "@autopilot/rules";

export const EDGE_CONFIG_SCHEMA = 1;

export interface EdgeRedirect {
  /** Path on the public domain, for example /old-page. */
  from: string;
  /** Path or absolute http(s) URL. */
  to: string;
  status: 301 | 302 | 307 | 308;
}

export interface JsonLdBlock {
  /** Stable id (letters, digits, _ and -), so a later change can replace or remove the block. */
  id: string;
  data: Record<string, unknown> | Record<string, unknown>[];
}

export interface HeadInjection {
  title?: string;
  metaDescription?: string;
  /** Absolute http(s) URL. */
  canonical?: string;
  jsonLd?: JsonLdBlock[];
}

export interface PrerenderConfig {
  enabled: boolean;
  /** Paths served from the snapshot store when a snapshot exists, to every visitor. */
  paths: string[];
  /** KV key prefix such as autopilot-edge/snapshots/r3-ab12cd34/; see snapshotKey(). Immutable per version. */
  snapshotKeyPrefix: string;
}

export interface EdgeRules {
  robotsTxt?: string;
  llmsTxt?: string;
  sitemapXml?: string;
  redirects: EdgeRedirect[];
  /** Keyed by normalised path (no trailing slash except "/"). */
  headInjections: Record<string, HeadInjection>;
  prerender: PrerenderConfig;
}

export interface EdgeConfig {
  schema: typeof EDGE_CONFIG_SCHEMA;
  /** Increments with every change, so each Worker version carries a distinct config. */
  revision: number;
  /** Where the builder actually serves the site, for example https://studio-nord.base44.app. */
  origin: string;
  rules: EdgeRules;
}

/** The pre rendered snapshot store: a Workers KV namespace binding in production, a map in tests. */
export interface SnapshotStore {
  get(key: string): Promise<string | null>;
}

export interface EdgeEnv {
  config: EdgeConfig;
  snapshots?: SnapshotStore | null;
  /** Fetches from the origin. In the Worker this is the global fetch. */
  fetchOrigin: (req: Request) => Promise<Response>;
}

export function emptyEdgeConfig(origin: string): EdgeConfig {
  return {
    schema: EDGE_CONFIG_SCHEMA,
    revision: 0,
    origin,
    rules: {
      redirects: [],
      headInjections: {},
      prerender: { enabled: false, paths: [], snapshotKeyPrefix: "autopilot-edge/snapshots/r0/" },
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Runtime (copied into the Worker). Keep these self contained.

/** Serves one request with the given config. Non read requests always pass straight to the origin. */
export async function handle(request: Request, env: EdgeEnv): Promise<Response> {
  const read = request.method === "GET" || request.method === "HEAD";
  const body = read ? undefined : await request.arrayBuffer();
  const toOrigin = () => env.fetchOrigin(edgeOriginRequest(request, env.config.origin, body));
  if (!read) return toOrigin();
  try {
    return await edgeRoute(request, env, toOrigin);
  } catch {
    // Fail open: any problem in the edge rules shows the original site rather than an error page.
    return toOrigin();
  }
}

function edgeOriginRequest(request: Request, origin: string, body: ArrayBuffer | undefined): Request {
  const src = new URL(request.url);
  const target = new URL(src.pathname + src.search, origin);
  const headers = new Headers(request.headers);
  headers.delete("host");
  return new Request(target.toString(), { method: request.method, headers, body, redirect: "manual" });
}

function edgeNormalizePath(pathname: string): string {
  let path = pathname || "/";
  try {
    path = decodeURI(path);
  } catch {
    // keep the raw path
  }
  if (!path.startsWith("/")) path = "/" + path;
  if (path.length > 1) path = path.replace(/\/+$/, "") || "/";
  return path;
}

/** KV key of a path's snapshot: prefix without its trailing slash plus the normalised path. */
function edgeSnapshotKey(prefix: string, path: string): string {
  return prefix.replace(/\/+$/, "") + edgeNormalizePath(path);
}

function edgeTextResponse(body: string, type: string, head: boolean, served: string): Response {
  return new Response(head ? null : body, {
    status: 200,
    headers: { "content-type": type, "x-autopilot-edge": served },
  });
}

async function edgeRoute(
  request: Request,
  env: EdgeEnv,
  toOrigin: () => Promise<Response>,
): Promise<Response> {
  const rules = env.config.rules;
  const url = new URL(request.url);
  const path = edgeNormalizePath(url.pathname);
  const head = request.method === "HEAD";

  for (const r of rules.redirects) {
    if (edgeNormalizePath(r.from) !== path) continue;
    const location = new URL(r.to, url);
    if (!location.search && url.search) location.search = url.search;
    return new Response(null, {
      status: r.status,
      headers: { location: location.toString(), "x-autopilot-edge": "redirect" },
    });
  }

  const files: Record<string, [string | undefined, string]> = {
    "/robots.txt": [rules.robotsTxt, "text/plain; charset=utf-8"],
    "/llms.txt": [rules.llmsTxt, "text/plain; charset=utf-8"],
    "/sitemap.xml": [rules.sitemapXml, "application/xml; charset=utf-8"],
  };
  const file = files[path];
  if (file && typeof file[0] === "string") return edgeTextResponse(file[0], file[1], head, "file");

  const inject = rules.headInjections[path];
  const pre = rules.prerender;
  if (pre.enabled && env.snapshots && pre.paths.some((p) => edgeNormalizePath(p) === path)) {
    // A store failure falls back to the origin, like a missing snapshot.
    const snapshot = await env.snapshots.get(edgeSnapshotKey(pre.snapshotKeyPrefix, path)).catch(() => null);
    if (typeof snapshot === "string") {
      const html = inject ? edgeApplyHead(snapshot, inject) : snapshot;
      return edgeTextResponse(html, "text/html; charset=utf-8", head, "prerender");
    }
  }

  const upstream = await toOrigin();
  const type = (upstream.headers.get("content-type") || "").toLowerCase();
  if (!inject || upstream.status !== 200 || !type.includes("text/html")) return upstream;
  const headers = new Headers(upstream.headers);
  for (const h of ["content-length", "content-encoding", "etag", "transfer-encoding"]) headers.delete(h);
  headers.set("x-autopilot-edge", "inject");
  const html = head ? null : edgeApplyHead(await upstream.text(), inject);
  return new Response(html, { status: 200, headers });
}

function edgeEscText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function edgeEscAttr(s: string): string {
  return edgeEscText(s).replace(/"/g, "&quot;");
}

/** String based head rewriter (HTMLRewriter style): replaces existing tags in the head, else appends. */
function edgeApplyHead(html: string, inj: HeadInjection): string {
  const end = /<\/head\s*>|<body\b/i.exec(html);
  let head = end ? html.slice(0, end.index) : html;
  const rest = end ? html.slice(end.index) : "";
  let added = "";
  const put = (re: RegExp, tag: string) => {
    let done = false;
    head = head.replace(re, () => (done ? "" : ((done = true), tag)));
    if (!done) added += tag;
  };
  if (typeof inj.title === "string")
    put(/<title\b[^>]*>[\s\S]*?<\/title\s*>/gi, "<title>" + edgeEscText(inj.title) + "</title>");
  if (typeof inj.metaDescription === "string")
    put(
      /<meta\b(?=[^>]*\bname\s*=\s*["']?description(?=["'\s/>]))[^>]*>/gi,
      '<meta name="description" content="' + edgeEscAttr(inj.metaDescription) + '">',
    );
  if (typeof inj.canonical === "string")
    put(
      /<link\b(?=[^>]*\brel\s*=\s*["']?canonical(?=["'\s/>]))[^>]*>/gi,
      '<link rel="canonical" href="' + edgeEscAttr(inj.canonical) + '">',
    );
  for (const block of inj.jsonLd || []) {
    const id = block.id.replace(/[^A-Za-z0-9_-]/g, "");
    const json = JSON.stringify(block.data).replace(/</g, "\\u003c");
    put(
      new RegExp(
        "<script\\b[^>]*\\bdata-autopilot-jsonld\\s*=\\s*[\"']" + id + "[\"'][^>]*>[\\s\\S]*?<\\/script\\s*>",
        "gi",
      ),
      '<script type="application/ld+json" data-autopilot-jsonld="' + id + '">' + json + "</script>",
    );
  }
  if (!added) return head + rest;
  if (end) return head + added + rest;
  const open = /<html\b[^>]*>/i.exec(head);
  if (!open) return added + head;
  const at = open.index + open[0].length;
  return head.slice(0, at) + "<head>" + added + "</head>" + head.slice(at);
}

const RUNTIME: ((...args: never[]) => unknown)[] = [
  handle,
  edgeOriginRequest,
  edgeNormalizePath,
  edgeSnapshotKey,
  edgeTextResponse,
  edgeRoute,
  edgeEscText,
  edgeEscAttr,
  edgeApplyHead,
];

/** Exposed for tests and for the Renderer, which applies the same head rules to snapshots it builds. */
export const applyHead = edgeApplyHead;
export const normalizeEdgePath = edgeNormalizePath;
export const snapshotKey = edgeSnapshotKey;

// ---------------------------------------------------------------------------------------------
// Validation and generation (Node side only).

export class EdgeConfigError extends Error {
  override name = "EdgeConfigError";
  constructor(readonly problems: string[]) {
    super(`The edge settings were rejected: ${problems.join(" ")}`);
  }
}

/** Workers script size limit on the free plan is 3 MB; stay under it uncompressed. */
export const MAX_WORKER_SOURCE_BYTES = 3 * 1024 * 1024;
const JSON_LD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HTTP_URL = /^https?:\/\//i;

function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Every link target in an llms.txt: markdown link targets plus bare URLs. */
export function llmsTxtLinks(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\]\(\s*<?([^)\s>]+)/g)) if (m[1]) out.add(m[1]);
  for (const m of text.matchAll(/https?:\/\/[^\s)>\]"']+/g)) out.add(m[0]);
  return [...out];
}

/** Every <loc> in a sitemap or sitemap index. */
export function sitemapLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/gi)].map((m) => (m[1] ?? "").replace(/&amp;/g, "&"));
}

/** Returns plain English problems; empty means the config is safe to deploy. */
export function validateEdgeConfig(cfg: EdgeConfig): string[] {
  const problems: string[] = [];
  const r = cfg.rules;
  if (cfg.schema !== EDGE_CONFIG_SCHEMA)
    problems.push(`Unknown edge settings version ${String(cfg.schema)}.`);
  if (!isHttpUrl(cfg.origin)) problems.push("The origin must be an http or https address.");

  const privateIn = (what: string, list: string[]) => {
    const bad = list.filter((l) => isPrivatePath(l));
    if (bad.length)
      problems.push(
        `The ${what} lists private addresses (${bad.join(", ")}); private paths are never published.`,
      );
  };

  if (r.sitemapXml !== undefined) {
    if (!/<(urlset|sitemapindex)\b/i.test(r.sitemapXml))
      problems.push("The sitemap is not a sitemap XML file.");
    privateIn("sitemap", sitemapLocs(r.sitemapXml));
  }
  if (r.llmsTxt !== undefined) privateIn("llms.txt", llmsTxtLinks(r.llmsTxt));

  const froms = new Set<string>();
  for (const d of r.redirects) {
    const from = edgeNormalizePath(d.from);
    if (!d.from.startsWith("/")) problems.push(`Redirect source ${d.from} must be a path starting with /.`);
    if (![301, 302, 307, 308].includes(d.status))
      problems.push(`Redirect ${d.from} has an unsupported status ${d.status}.`);
    if (!d.to.startsWith("/") && !(HTTP_URL.test(d.to) && isHttpUrl(d.to)))
      problems.push(`Redirect target ${d.to} must be a path or an http or https address.`);
    if (d.to.startsWith("/") && edgeNormalizePath(d.to.split("?")[0] ?? d.to) === from)
      problems.push(`Redirect ${d.from} points at itself.`);
    if (froms.has(from)) problems.push(`There are two redirects for ${d.from}.`);
    froms.add(from);
  }
  for (const d of r.redirects) {
    if (d.to.startsWith("/") && froms.has(edgeNormalizePath(d.to.split("?")[0] ?? d.to)))
      problems.push(`Redirect ${d.from} leads to another redirect (${d.to}); point it at the final page.`);
  }
  privateIn(
    "redirect list",
    r.redirects.flatMap((d) => [d.from, d.to]),
  );

  for (const [path, inj] of Object.entries(r.headInjections)) {
    if (!path.startsWith("/") || edgeNormalizePath(path) !== path)
      problems.push(`Head changes for ${path} must use a normalised path such as /about.`);
    if (inj.canonical !== undefined && !isHttpUrl(inj.canonical))
      problems.push(`The canonical address for ${path} must be a full http or https address.`);
    const ids = new Set<string>();
    for (const b of inj.jsonLd ?? []) {
      if (!JSON_LD_ID.test(b.id))
        problems.push(`Schema block id ${b.id} may use only letters, digits, _ and -.`);
      if (ids.has(b.id)) problems.push(`Schema block id ${b.id} is used twice on ${path}.`);
      ids.add(b.id);
      if (b.data === null || typeof b.data !== "object")
        problems.push(`Schema block ${b.id} must be a JSON object.`);
    }
  }
  privateIn("head change list", Object.keys(r.headInjections));

  const pre = r.prerender;
  if (!pre.snapshotKeyPrefix) problems.push("Prerender needs a snapshot key prefix.");
  for (const p of pre.paths) if (!p.startsWith("/")) problems.push(`Prerender path ${p} must start with /.`);
  privateIn("prerender list", pre.paths);
  return problems;
}

/** Generates the ES module Worker source (`export default { fetch }`) for a config. Throws EdgeConfigError. */
export function generateWorkerSource(config: EdgeConfig): string {
  const problems = validateEdgeConfig(config);
  if (problems.length) throw new EdgeConfigError(problems);
  const source = [
    `// Autopilot Core edge worker, settings version ${config.schema}, revision ${config.revision}.`,
    "// Generated: change it through Autopilot Core, not by hand. Removing the route restores the original site.",
    // Some TypeScript transpilers wrap functions with a __name helper; make it a no op.
    "const __name = (fn) => fn;",
    `const CONFIG = ${JSON.stringify(config)};`,
    ...RUNTIME.map((fn) => fn.toString()),
    `export default {
  async fetch(request, env) {
    return handle(request, { config: CONFIG, snapshots: env.SNAPSHOTS || null, fetchOrigin: (r) => fetch(r) });
  },
};`,
  ].join("\n\n");
  const bytes = Buffer.byteLength(source, "utf8");
  if (bytes > MAX_WORKER_SOURCE_BYTES)
    throw new EdgeConfigError([
      `The edge worker would be ${Math.ceil(bytes / 1024)} KB, over the 3 MB Worker limit.`,
    ]);
  return source;
}
