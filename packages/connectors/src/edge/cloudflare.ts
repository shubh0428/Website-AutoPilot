// Minimal Cloudflare API client for the edge layer. Base https://api.cloudflare.com/client/v4, bearer
// API token. Every response is the standard envelope { success, errors[{code,message}], messages, result }.
//
// Endpoints used (developers.cloudflare.com/api):
//   GET    /accounts/{account}/workers/subdomain                         account workers.dev subdomain
//   PUT    /accounts/{account}/workers/scripts/{name}                    create the Worker (multipart module
//                                                                         upload; deploys that code, but with no
//                                                                         route it serves nothing on the domain)
//   POST   /accounts/{account}/workers/scripts/{name}/subdomain          { enabled, previews_enabled }
//   POST   /accounts/{account}/workers/scripts/{name}/versions           upload a version WITHOUT deploying it
//   GET    /accounts/{account}/workers/scripts/{name}/versions           { items: [{ id, number, metadata }] }
//   GET    /accounts/{account}/workers/scripts/{name}/deployments        { deployments: [newest first] }
//   POST   /accounts/{account}/workers/scripts/{name}/deployments        { strategy: "percentage", versions }
//   GET    /zones/{zone}/workers/routes                                  [{ id, pattern, script }]
//   POST   /zones/{zone}/workers/routes                                  { pattern, script }
//   DELETE /zones/{zone}/workers/routes/{route}
//   PUT    /accounts/{account}/storage/kv/namespaces/{ns}/values/{key}   raw value body
//   GET    /accounts/{account}/storage/kv/namespaces/{ns}/values/{key}   raw value (404 when missing)
//
// Version preview URLs follow the workers.dev scheme https://{first 8 of version id}-{script}.{subdomain}.workers.dev
// (wrangler versions upload) and need previews_enabled on the script.
//
// Token permissions: Account "Workers Scripts: Edit", "Workers KV Storage: Edit"; Zone "Workers Routes: Edit".
// Nothing else: no access to DNS, SSL, analytics or any customer data. The token is never logged or put in errors.

export const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

export interface CloudflareOptions {
  accountId: string;
  zoneId: string;
  apiToken: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Overrides the workers.dev preview URL scheme (the sandbox serves previews on local ports). */
  previewUrl?: (scriptName: string, versionId: string, subdomain: string) => string;
}

export interface CfMessage {
  code: number;
  message: string;
}

export interface WorkerVersion {
  id: string;
  number: number;
  metadata: {
    created_on: string;
    modified_on?: string;
    source?: string;
    hasPreview?: boolean;
    author_email?: string;
  };
  annotations?: Record<string, string>;
}

export interface WorkerDeployment {
  id: string;
  created_on: string;
  source?: string;
  strategy: "percentage";
  versions: { version_id: string; percentage: number }[];
  annotations?: Record<string, string>;
}

export interface WorkerRoute {
  id: string;
  pattern: string;
  script?: string;
}

export type WorkerBinding = { type: "kv_namespace"; name: string; namespace_id: string };

export interface WorkerModule {
  /** ES module source with `export default { fetch }`. */
  source: string;
  bindings: WorkerBinding[];
  compatibilityDate: string;
}

export class CloudflareApiError extends Error {
  override name = "CloudflareApiError";
  constructor(
    message: string,
    readonly status: number,
    readonly codes: number[],
  ) {
    super(message);
  }
}

/** Cloudflare error code for "this Worker does not exist". */
export const CF_SCRIPT_NOT_FOUND = 10007;
const MAIN_MODULE = "worker.js";

export class CloudflareClient {
  private readonly base: string;
  private readonly doFetch: typeof fetch;
  private subdomain: string | null = null;

  constructor(private readonly opts: CloudflareOptions) {
    this.base = (opts.baseUrl ?? CLOUDFLARE_API).replace(/\/$/, "");
    this.doFetch = opts.fetch ?? fetch;
  }

  private async send(
    what: string,
    method: string,
    path: string,
    body?: RequestInit["body"],
    type?: string,
  ): Promise<Response> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.opts.apiToken}` };
    if (type) headers["content-type"] = type;
    let res: Response;
    try {
      res = await this.doFetch(`${this.base}${path}`, { method, headers, body });
    } catch (e) {
      throw new CloudflareApiError(
        `${what} failed: Cloudflare could not be reached (${(e as Error).message}).`,
        0,
        [],
      );
    }
    return res;
  }

  private async call<T>(
    what: string,
    method: string,
    path: string,
    body?: RequestInit["body"],
    type?: string,
  ): Promise<T> {
    return this.parse<T>(what, await this.send(what, method, path, body, type));
  }

  private async parse<T>(what: string, res: Response): Promise<T> {
    const text = await res.text();
    let env: { success?: boolean; errors?: CfMessage[]; result?: T } = {};
    try {
      env = JSON.parse(text) as typeof env;
    } catch {
      // not JSON: handled below
    }
    if (!res.ok || env.success === false) {
      const errors = env.errors ?? [];
      const detail = errors.length
        ? errors.map((e) => `${e.message} (code ${e.code})`).join("; ")
        : text.slice(0, 200);
      const hint =
        res.status === 401 || res.status === 403
          ? " The Cloudflare token is missing a permission or was revoked."
          : "";
      throw new CloudflareApiError(
        `${what} failed: Cloudflare answered ${res.status}: ${detail}.${hint}`,
        res.status,
        errors.map((e) => e.code),
      );
    }
    return env.result as T;
  }

  private moduleForm(mod: WorkerModule, annotations?: Record<string, string>): FormData {
    const form = new FormData();
    const metadata = {
      main_module: MAIN_MODULE,
      compatibility_date: mod.compatibilityDate,
      bindings: mod.bindings,
      ...(annotations ? { annotations } : {}),
    };
    form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
    form.append(MAIN_MODULE, new Blob([mod.source], { type: "application/javascript+module" }), MAIN_MODULE);
    return form;
  }

  private script(name: string) {
    return `/accounts/${encodeURIComponent(this.opts.accountId)}/workers/scripts/${encodeURIComponent(name)}`;
  }

  private kvValue(namespaceId: string, key: string) {
    return `/accounts/${encodeURIComponent(this.opts.accountId)}/storage/kv/namespaces/${encodeURIComponent(namespaceId)}/values/${encodeURIComponent(key)}`;
  }

  async workersSubdomain(): Promise<string> {
    if (this.subdomain) return this.subdomain;
    const r = await this.call<{ subdomain: string }>(
      "Reading the workers.dev subdomain",
      "GET",
      `/accounts/${encodeURIComponent(this.opts.accountId)}/workers/subdomain`,
    );
    this.subdomain = r.subdomain;
    return r.subdomain;
  }

  /** Creates (or overwrites and deploys) the Worker script. Used once, for the pass through baseline. */
  async uploadScript(name: string, mod: WorkerModule): Promise<void> {
    await this.call("Creating the edge worker", "PUT", this.script(name), this.moduleForm(mod));
  }

  /** Turns on version preview URLs and keeps the script's own workers.dev route off. */
  async setScriptSubdomain(
    name: string,
    opts: { enabled: boolean; previewsEnabled: boolean },
  ): Promise<void> {
    await this.call(
      "Turning on edge worker previews",
      "POST",
      `${this.script(name)}/subdomain`,
      JSON.stringify({ enabled: opts.enabled, previews_enabled: opts.previewsEnabled }),
      "application/json",
    );
  }

  /** Uploads a version without deploying it: visitors keep seeing the active version. */
  async uploadVersion(
    name: string,
    mod: WorkerModule,
    annotations: Record<string, string>,
  ): Promise<WorkerVersion> {
    return this.call<WorkerVersion>(
      "Uploading an edge worker version",
      "POST",
      `${this.script(name)}/versions`,
      this.moduleForm(mod, annotations),
    );
  }

  async listVersions(name: string): Promise<WorkerVersion[]> {
    const r = await this.call<{ items: WorkerVersion[] }>(
      "Listing edge worker versions",
      "GET",
      `${this.script(name)}/versions`,
    );
    return r.items;
  }

  /** Newest first. */
  async listDeployments(name: string): Promise<WorkerDeployment[]> {
    const r = await this.call<{ deployments: WorkerDeployment[] }>(
      "Listing edge worker deployments",
      "GET",
      `${this.script(name)}/deployments`,
    );
    return r.deployments;
  }

  /** The version serving 100% of traffic for the script, or null when nothing is deployed. */
  async activeVersionId(name: string): Promise<string | null> {
    const [latest] = await this.listDeployments(name);
    return latest?.versions.find((v) => v.percentage === 100)?.version_id ?? null;
  }

  async deployVersion(name: string, versionId: string, message: string): Promise<WorkerDeployment> {
    return this.call<WorkerDeployment>(
      "Deploying the edge worker version",
      "POST",
      `${this.script(name)}/deployments`,
      JSON.stringify({
        strategy: "percentage",
        versions: [{ version_id: versionId, percentage: 100 }],
        annotations: { "workers/message": message.slice(0, 1000) },
      }),
      "application/json",
    );
  }

  async listRoutes(): Promise<WorkerRoute[]> {
    return this.call<WorkerRoute[]>(
      "Listing edge routes",
      "GET",
      `/zones/${encodeURIComponent(this.opts.zoneId)}/workers/routes`,
    );
  }

  async createRoute(pattern: string, script: string): Promise<WorkerRoute> {
    return this.call<WorkerRoute>(
      "Routing the domain through the edge worker",
      "POST",
      `/zones/${encodeURIComponent(this.opts.zoneId)}/workers/routes`,
      JSON.stringify({ pattern, script }),
      "application/json",
    );
  }

  async deleteRoute(routeId: string): Promise<void> {
    await this.call(
      "Removing the edge route",
      "DELETE",
      `/zones/${encodeURIComponent(this.opts.zoneId)}/workers/routes/${encodeURIComponent(routeId)}`,
    );
  }

  async kvPut(namespaceId: string, key: string, value: string): Promise<void> {
    await this.call(
      "Saving to edge storage",
      "PUT",
      this.kvValue(namespaceId, key),
      value,
      "text/plain; charset=utf-8",
    );
  }

  /** Raw value, or null when the key does not exist. */
  async kvGet(namespaceId: string, key: string): Promise<string | null> {
    const what = "Reading edge storage";
    const res = await this.send(what, "GET", this.kvValue(namespaceId, key));
    if (res.status === 404) return null;
    if (!res.ok) await this.parse(what, res); // throws the plain English error
    return res.text();
  }

  async versionPreviewUrl(name: string, versionId: string): Promise<string> {
    const sub = await this.workersSubdomain();
    if (this.opts.previewUrl) return this.opts.previewUrl(name, versionId, sub);
    return `https://${versionId.slice(0, 8)}-${name}.${sub}.workers.dev`;
  }
}
