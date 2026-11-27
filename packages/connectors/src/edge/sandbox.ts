// Edge layer sandbox: everything the EdgeConnector talks to, on local ports (port 0), no real network.
//   1. Origin: a JS rendered site like Base44 (tiny HTML shell plus a script; every unknown path gets the
//      shell with 200, the way single page app hosts answer).
//   2. Fake Cloudflare API under /client/v4 with the endpoints edge/cloudflare.ts calls and the documented
//      envelope { success, errors, messages, result }: Workers scripts (module multipart upload), versions
//      (upload without deploy, list), deployments (percentage strategy), script subdomain (previews), zone
//      Workers routes, account workers.dev subdomain and Workers KV values. Uploaded modules are really
//      imported, so a script that fails to start is rejected like Cloudflare does (code 10021).
//   3. Edge server = the public domain: when a route for the sandbox hostname points at the script it runs
//      the ACTIVE deployment's module (default.fetch with the SNAPSHOTS KV binding) in front of the origin;
//      with no route it proxies straight to the origin, byte for byte.
//   4. One preview server per uploaded version (the workers.dev version preview URL stand in).
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { CloudflareClient, type WorkerDeployment, type WorkerRoute } from "./cloudflare";

interface WorkerExports {
  default: { fetch(request: Request, env: Record<string, unknown>): Promise<Response> };
}

export interface FakeVersion {
  id: string;
  number: number;
  created_on: string;
  annotations: Record<string, string>;
  bindings: { type: string; name: string; namespace_id?: string }[];
  compatibility_date: string;
  source: string;
  module: WorkerExports;
  previewUrl: string;
}

export interface FakeScript {
  name: string;
  created_on: string;
  versions: FakeVersion[];
  /** Newest first. */
  deployments: WorkerDeployment[];
  workersDevEnabled: boolean;
  previewsEnabled: boolean;
}

export interface FakeCloudflareState {
  scripts: Map<string, FakeScript>;
  routes: Map<string, WorkerRoute>;
  kv: Map<string, Map<string, string>>;
}

export interface EdgeSandbox {
  /** Public hostname the zone route covers. */
  hostname: string;
  /** The edge server: what visitors of the domain see. */
  liveOrigin: string;
  /** The builder's own address. */
  originUrl: string;
  /** Fake https://api.cloudflare.com/client/v4. */
  apiBase: string;
  accountId: string;
  zoneId: string;
  apiToken: string;
  kvNamespaceId: string;
  scriptName: string;
  routePattern: string;
  state: FakeCloudflareState;
  /** A Cloudflare client wired to the fake API (preview URLs map to the local preview servers). */
  client(fetchImpl?: typeof fetch): CloudflareClient;
  /** The fully rendered HTML the origin's script produces for a path, as a headless browser would capture it. */
  renderedHtml(path: string): string;
  close(): Promise<void>;
}

const PAGES: Record<string, { title: string; heading: string; text: string }> = {
  "/": {
    title: "Studio Nord",
    heading: "Calm interiors for busy homes",
    text: "Studio Nord designs living rooms, kitchens and offices in Oslo.",
  },
  "/about": {
    title: "About Studio Nord",
    heading: "About us",
    text: "A team of six interior designers founded in 2014.",
  },
  "/projects": {
    title: "Projects",
    heading: "Recent projects",
    text: "Twelve homes finished this year, from flats to cabins.",
  },
};

const SHELL = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Studio Nord</title>
<script type="module" crossorigin src="/assets/index-4f2a.js"></script>
</head>
<body>
<div id="root"></div>
</body>
</html>
`;

const APP_JS = `const pages = ${JSON.stringify(PAGES)};
const page = pages[location.pathname.replace(/\\/+$/, "") || "/"] || { title: "Not found", heading: "Not found", text: "" };
document.title = page.title;
document.getElementById("root").innerHTML = "<main><h1>" + page.heading + "</h1><p>" + page.text + "</p></main>";
`;

function rendered(path: string): string {
  const p = PAGES[path.replace(/\/+$/, "") || "/"] ?? { title: "Not found", heading: "Not found", text: "" };
  return SHELL.replace("<title>Studio Nord</title>", `<title>${p.title}</title>`).replace(
    '<div id="root"></div>',
    `<div id="root"><main><h1>${p.heading}</h1><p>${p.text}</p></main></div>`,
  );
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function webHeaders(req: IncomingMessage): Headers {
  const h = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    for (const one of Array.isArray(v) ? v : [v]) h.append(k, one);
  }
  return h;
}

async function webRequest(req: IncomingMessage, base: string): Promise<Request> {
  const method = req.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : await readBody(req);
  return new Request(new URL(req.url ?? "/", base), { method, headers: webHeaders(req), body });
}

const HOP_BY_HOP: Record<string, true> = { connection: true, "keep-alive": true, "transfer-encoding": true };

async function sendWeb(res: ServerResponse, r: Response, method: string | undefined): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  r.headers.forEach((v, k) => {
    if (!HOP_BY_HOP[k] && k !== "set-cookie") headers[k] = v;
  });
  const cookies = r.headers.getSetCookie();
  if (cookies.length) headers["set-cookie"] = cookies;
  const body = Buffer.from(await r.arrayBuffer());
  if (method !== "HEAD" && headers["content-length"] === undefined)
    headers["content-length"] = String(body.length);
  res.writeHead(r.status, headers);
  res.end(method === "HEAD" ? undefined : body);
}

async function listen(server: Server): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.listen(0, "127.0.0.1", resolve);
  await promise;
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function loadWorker(source: string): Promise<WorkerExports> {
  // Runtime selected: the module is whatever source was uploaded, so a static import cannot work.
  const mod = (await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`
  )) as Partial<WorkerExports>;
  if (typeof mod.default?.fetch !== "function") throw new Error("No default export with a fetch handler");
  return mod as WorkerExports;
}

class CfError extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

export async function startEdgeSandbox(
  opts: { hostname?: string; scriptName?: string } = {},
): Promise<EdgeSandbox> {
  const hostname = opts.hostname ?? "studio-nord.test";
  const scriptName = opts.scriptName ?? "autopilot-edge-studio-nord";
  const accountId = randomUUID().replace(/-/g, "");
  const zoneId = randomUUID().replace(/-/g, "");
  const apiToken = `cf-sandbox-${randomUUID()}`;
  const kvNamespaceId = randomUUID().replace(/-/g, "");
  const subdomain = "studio-nord";
  const state: FakeCloudflareState = {
    scripts: new Map(),
    routes: new Map(),
    kv: new Map([[kvNamespaceId, new Map()]]),
  };
  const servers: Server[] = [];

  // 1. Origin (Base44 style JS app).
  const origin = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://origin").pathname;
    if (req.method === "POST") {
      void readBody(req).then((b) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ received: b.toString("utf8") }));
      });
      return;
    }
    const [type, body] =
      path === "/assets/index-4f2a.js"
        ? ["text/javascript; charset=utf-8", APP_JS]
        : path === "/robots.txt"
          ? ["text/plain; charset=utf-8", "User-agent: *\nAllow: /\n"]
          : ["text/html; charset=utf-8", SHELL];
    res.writeHead(200, {
      "content-type": type,
      etag: `"${body.length.toString(16)}"`,
      "x-builder": "base44-sandbox",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  });
  servers.push(origin);
  const originUrl = await listen(origin);

  const snapshotsBinding = (ns: string | undefined) => ({
    get: async (key: string) => (ns ? (state.kv.get(ns)?.get(key) ?? null) : null),
  });
  const runVersion = (v: FakeVersion, request: Request) => {
    const kv = v.bindings.find((b) => b.type === "kv_namespace" && b.name === "SNAPSHOTS");
    return v.module.default.fetch(request, { SNAPSHOTS: snapshotsBinding(kv?.namespace_id) });
  };
  const toOrigin = async (request: Request) => {
    const u = new URL(request.url);
    const headers = new Headers(request.headers);
    headers.delete("host");
    const body =
      request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer();
    return fetch(new URL(u.pathname + u.search, originUrl), {
      method: request.method,
      headers,
      body,
      redirect: "manual",
    });
  };

  // 4. Preview servers, one per version.
  const startPreview = async (v: Omit<FakeVersion, "previewUrl">): Promise<string> => {
    const server = createServer((req, res) => {
      void (async () => {
        const request = await webRequest(req, `http://${req.headers.host ?? "127.0.0.1"}`);
        await sendWeb(res, await runVersion(v as FakeVersion, request), req.method);
      })().catch((e: Error) => {
        res.writeHead(500);
        res.end(`Preview failed: ${e.message}`);
      });
    });
    servers.push(server);
    return listen(server);
  };

  // 3. Edge server: the public domain.
  const routeMatches = (pattern: string, path: string) => {
    const slash = pattern.indexOf("/");
    const host = slash === -1 ? pattern : pattern.slice(0, slash);
    const pathPattern = slash === -1 ? "/*" : pattern.slice(slash);
    const hostOk =
      host === hostname ||
      (host.startsWith("*.") && hostname.endsWith(host.slice(1))) ||
      host === `*${hostname}`;
    const pathOk = pathPattern.endsWith("*")
      ? path.startsWith(pathPattern.slice(0, -1))
      : path === pathPattern;
    return hostOk && pathOk;
  };
  let liveOrigin = "";
  const edge = createServer((req, res) => {
    void (async () => {
      const request = await webRequest(req, liveOrigin);
      const path = new URL(request.url).pathname;
      const route = [...state.routes.values()].find((r) => r.script && routeMatches(r.pattern, path));
      const script = route?.script ? state.scripts.get(route.script) : undefined;
      const activeId = script?.deployments[0]?.versions.find((v) => v.percentage === 100)?.version_id;
      const version = script?.versions.find((v) => v.id === activeId);
      await sendWeb(res, version ? await runVersion(version, request) : await toOrigin(request), req.method);
    })().catch((e: Error) => {
      res.writeHead(502);
      res.end(`Edge sandbox failed: ${e.message}`);
    });
  });
  servers.push(edge);
  liveOrigin = await listen(edge);

  // 2. Fake Cloudflare API.
  const ok = (result: unknown) => ({ success: true, errors: [], messages: [], result });
  const script = (name: string) => {
    const s = state.scripts.get(name);
    if (!s) throw new CfError(404, 10007, "This Worker does not exist on your account.");
    return s;
  };
  const checkAccount = (id: string) => {
    if (id !== accountId)
      throw new CfError(
        404,
        7003,
        `Could not route to /accounts/${id}, perhaps your object identifier is invalid?`,
      );
  };
  const checkZone = (id: string) => {
    if (id !== zoneId)
      throw new CfError(
        404,
        7003,
        `Could not route to /zones/${id}, perhaps your object identifier is invalid?`,
      );
  };
  const json = async <T>(req: Request): Promise<T> => {
    try {
      return (await req.json()) as T;
    } catch {
      throw new CfError(400, 10026, "Could not parse request body as JSON.");
    }
  };
  const addVersion = async (s: FakeScript, req: Request): Promise<FakeVersion> => {
    const type = req.headers.get("content-type") ?? "";
    if (!type.startsWith("multipart/form-data"))
      throw new CfError(400, 10001, "Expected a multipart/form-data upload.");
    const form = await req.formData();
    const metaPart = form.get("metadata");
    if (!(metaPart instanceof Blob)) throw new CfError(400, 10001, "Missing metadata part.");
    const meta = JSON.parse(await metaPart.text()) as {
      main_module?: string;
      compatibility_date?: string;
      bindings?: FakeVersion["bindings"];
      annotations?: Record<string, string>;
    };
    if (!meta.main_module)
      throw new CfError(400, 10021, "Version uploads need a module Worker: metadata.main_module is missing.");
    const main = form.get(meta.main_module);
    if (!(main instanceof Blob)) throw new CfError(400, 10021, `No such module "${meta.main_module}".`);
    if (main.type !== "application/javascript+module")
      throw new CfError(400, 10021, "The main module must have type application/javascript+module.");
    for (const b of meta.bindings ?? []) {
      if (b.type === "kv_namespace" && !state.kv.has(b.namespace_id ?? ""))
        throw new CfError(400, 10041, `KV namespace '${b.namespace_id}' is not valid.`);
    }
    const source = await main.text();
    let module: WorkerExports;
    try {
      module = await loadWorker(source);
    } catch (e) {
      throw new CfError(400, 10021, `Uncaught Error: script startup failed: ${(e as Error).message}`);
    }
    const base = {
      id: randomUUID(),
      number: s.versions.length + 1,
      created_on: new Date().toISOString(),
      annotations: { ...(meta.annotations ?? {}), "workers/triggered_by": "upload" },
      bindings: meta.bindings ?? [],
      compatibility_date: meta.compatibility_date ?? "2021-01-01",
      source,
      module,
    };
    const v: FakeVersion = { ...base, previewUrl: await startPreview(base) };
    s.versions.push(v);
    return v;
  };
  const versionView = (v: FakeVersion) => ({
    id: v.id,
    number: v.number,
    metadata: {
      created_on: v.created_on,
      modified_on: v.created_on,
      source: "api",
      hasPreview: true,
      author_email: "api@studio-nord.test",
    },
    annotations: v.annotations,
  });
  const deploy = (
    s: FakeScript,
    versions: { version_id: string; percentage: number }[],
    message?: string,
  ) => {
    const total = versions.reduce((n, v) => n + v.percentage, 0);
    if (total !== 100) throw new CfError(400, 10159, "Version percentages must add up to 100.");
    for (const v of versions)
      if (!s.versions.some((x) => x.id === v.version_id))
        throw new CfError(400, 10160, `Version ${v.version_id} does not exist.`);
    const d: WorkerDeployment = {
      id: randomUUID(),
      created_on: new Date().toISOString(),
      source: "api",
      strategy: "percentage",
      versions,
      annotations: message ? { "workers/message": message } : {},
    };
    s.deployments.unshift(d);
    return d;
  };

  const api = async (req: Request): Promise<{ status: number; body: unknown; raw?: string }> => {
    if (req.headers.get("authorization") !== `Bearer ${apiToken}`)
      throw new CfError(403, 10000, "Authentication error");
    const url = new URL(req.url);
    const parts = url.pathname
      .replace(/^\/client\/v4/, "")
      .split("/")
      .slice(1)
      .map(decodeURIComponent);
    const m = req.method;
    const [root, id, a, b, c, d] = parts;
    if (root === "accounts" && id) {
      checkAccount(id);
      if (a === "workers" && b === "subdomain" && parts.length === 4 && m === "GET")
        return { status: 200, body: ok({ subdomain }) };
      if (a === "workers" && b === "scripts" && c) {
        if (parts.length === 5 && m === "PUT") {
          const s: FakeScript = state.scripts.get(c) ?? {
            name: c,
            created_on: new Date().toISOString(),
            versions: [],
            deployments: [],
            workersDevEnabled: true,
            previewsEnabled: false,
          };
          const v = await addVersion(s, req);
          state.scripts.set(c, s);
          deploy(s, [{ version_id: v.id, percentage: 100 }]);
          return {
            status: 200,
            body: ok({
              id: c,
              etag: v.id.replace(/-/g, ""),
              handlers: ["fetch"],
              created_on: s.created_on,
              modified_on: v.created_on,
              usage_model: "standard",
            }),
          };
        }
        const s = script(c);
        if (d === "subdomain" && parts.length === 6 && m === "POST") {
          const body = await json<{ enabled?: boolean; previews_enabled?: boolean }>(req);
          if (typeof body.enabled !== "boolean") throw new CfError(400, 10001, "enabled is required.");
          s.workersDevEnabled = body.enabled;
          s.previewsEnabled = body.previews_enabled ?? body.enabled;
          return {
            status: 200,
            body: ok({ enabled: s.workersDevEnabled, previews_enabled: s.previewsEnabled }),
          };
        }
        if (d === "versions" && parts.length === 6) {
          if (m === "GET")
            return { status: 200, body: ok({ items: [...s.versions].reverse().map(versionView) }) };
          if (m === "POST") {
            const v = await addVersion(s, req);
            return {
              status: 200,
              body: ok({
                ...versionView(v),
                resources: {
                  bindings: v.bindings,
                  script: { etag: v.id.replace(/-/g, ""), handlers: ["fetch"] },
                  script_runtime: { compatibility_date: v.compatibility_date, usage_model: "standard" },
                },
                startup_time_ms: 3,
              }),
            };
          }
        }
        if (d === "deployments" && parts.length === 6) {
          if (m === "GET") return { status: 200, body: ok({ deployments: s.deployments }) };
          if (m === "POST") {
            const body = await json<{
              strategy?: string;
              versions?: { version_id: string; percentage: number }[];
              annotations?: Record<string, string>;
            }>(req);
            if (body.strategy !== "percentage" || !Array.isArray(body.versions))
              throw new CfError(400, 10001, "strategy must be percentage with a versions list.");
            return { status: 200, body: ok(deploy(s, body.versions, body.annotations?.["workers/message"])) };
          }
        }
      }
      const key = parts[7];
      if (
        a === "storage" &&
        b === "kv" &&
        c === "namespaces" &&
        d &&
        parts[6] === "values" &&
        parts.length === 8 &&
        key
      ) {
        const ns = state.kv.get(d);
        if (!ns) throw new CfError(404, 10013, "namespace not found");
        if (m === "PUT") {
          ns.set(key, await req.text());
          return { status: 200, body: ok({}) };
        }
        if (m === "GET") {
          const v = ns.get(key);
          if (v === undefined) throw new CfError(404, 10009, "get: 'key not found'");
          return { status: 200, body: null, raw: v };
        }
      }
    }
    if (root === "zones" && id && a === "workers" && b === "routes") {
      checkZone(id);
      if (parts.length === 4 && m === "GET") return { status: 200, body: ok([...state.routes.values()]) };
      if (parts.length === 4 && m === "POST") {
        const body = await json<{ pattern?: string; script?: string }>(req);
        if (!body.pattern) throw new CfError(400, 10022, "Route pattern is required.");
        if ([...state.routes.values()].some((r) => r.pattern === body.pattern))
          throw new CfError(409, 10020, "A route with the same pattern already exists.");
        if (body.script) script(body.script);
        const route: WorkerRoute = {
          id: randomUUID().replace(/-/g, ""),
          pattern: body.pattern,
          script: body.script,
        };
        state.routes.set(route.id, route);
        return { status: 200, body: ok(route) };
      }
      if (parts.length === 5 && c && m === "DELETE") {
        if (!state.routes.delete(c)) throw new CfError(404, 10021, "Route not found.");
        return { status: 200, body: ok({ id: c }) };
      }
    }
    throw new CfError(404, 7000, "No route for that URI");
  };

  const cfServer = createServer((req, res) => {
    void (async () => {
      const request = await webRequest(req, "http://cloudflare.sandbox");
      try {
        const out = await api(request);
        if (out.raw !== undefined) {
          res.writeHead(out.status, { "content-type": "application/octet-stream" });
          res.end(out.raw);
          return;
        }
        res.writeHead(out.status, { "content-type": "application/json" });
        res.end(JSON.stringify(out.body));
      } catch (err) {
        const e = err instanceof CfError ? err : new CfError(500, 10013, (err as Error).message);
        res.writeHead(e.status, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            success: false,
            errors: [{ code: e.code, message: e.message }],
            messages: [],
            result: null,
          }),
        );
      }
    })();
  });
  servers.push(cfServer);
  const apiBase = `${await listen(cfServer)}/client/v4`;

  const previewOf = (versionId: string) => {
    for (const s of state.scripts.values()) {
      const v = s.versions.find((x) => x.id === versionId);
      if (v) return v.previewUrl;
    }
    throw new Error(`No preview server for version ${versionId}`);
  };

  return {
    hostname,
    liveOrigin,
    originUrl,
    apiBase,
    accountId,
    zoneId,
    apiToken,
    kvNamespaceId,
    scriptName,
    routePattern: `${hostname}/*`,
    state,
    client: (fetchImpl) =>
      new CloudflareClient({
        accountId,
        zoneId,
        apiToken,
        baseUrl: apiBase,
        fetch: fetchImpl,
        previewUrl: (_name, versionId) => previewOf(versionId),
      }),
    renderedHtml: rendered,
    close: async () => {
      await Promise.all(
        servers.map((s) => {
          const { promise, resolve } = Promise.withResolvers<void>();
          s.closeAllConnections();
          s.close(() => resolve());
          return promise;
        }),
      );
    },
  };
}
