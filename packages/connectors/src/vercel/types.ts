// The slice of the Vercel API Courier and Sentinel use. Never changes a client's env vars (spec section 10).

export type DeploymentState = "QUEUED" | "BUILDING" | "READY" | "ERROR" | "CANCELED";

export interface Deployment {
  id: string;
  url: string; // https URL
  state: DeploymentState;
  target: "production" | "preview";
  sha?: string;
  branch?: string;
  createdAt: number;
}

export interface VercelApi {
  listDeployments(
    projectId: string,
    q: { target?: "production" | "preview"; sha?: string; branch?: string; limit?: number },
  ): Promise<Deployment[]>;
  getDeployment(id: string): Promise<Deployment>;
  /** Instant rollback: point production at an earlier deployment. */
  rollback(projectId: string, deploymentId: string): Promise<void>;
  productionUrl(projectId: string): Promise<string>;
}

interface DeploymentJson {
  uid?: string;
  id?: string;
  url: string;
  state?: DeploymentState;
  readyState?: DeploymentState;
  target?: string | null;
  created?: number;
  createdAt?: number;
  meta?: { githubCommitSha?: string; githubCommitRef?: string };
}

const toDeployment = (d: DeploymentJson): Deployment => ({
  id: d.uid ?? d.id ?? "",
  url: d.url.startsWith("http") ? d.url : `https://${d.url}`,
  state: d.state ?? d.readyState ?? "QUEUED",
  target: d.target === "production" ? "production" : "preview",
  sha: d.meta?.githubCommitSha,
  branch: d.meta?.githubCommitRef,
  createdAt: d.created ?? d.createdAt ?? 0,
});

export class VercelRest implements VercelApi {
  constructor(
    private readonly token: string,
    private readonly teamId?: string,
  ) {}

  private async call<T>(method: string, path: string): Promise<T> {
    const sep = path.includes("?") ? "&" : "?";
    const res = await fetch(
      `https://api.vercel.com${path}${this.teamId ? `${sep}teamId=${this.teamId}` : ""}`,
      {
        method,
        headers: { authorization: `Bearer ${this.token}` },
      },
    );
    if (!res.ok) throw new Error(`Vercel ${method} ${path.split("?")[0]} failed with status ${res.status}`);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }

  async listDeployments(
    projectId: string,
    q: { target?: "production" | "preview"; sha?: string; branch?: string; limit?: number },
  ) {
    const params = new URLSearchParams({ projectId, limit: String(q.limit ?? 20) });
    if (q.target) params.set("target", q.target);
    if (q.sha) params.set("sha", q.sha);
    if (q.branch) params.set("branch", q.branch);
    const j = await this.call<{ deployments: DeploymentJson[] }>("GET", `/v6/deployments?${params}`);
    return j.deployments.map(toDeployment);
  }
  async getDeployment(id: string) {
    return toDeployment(await this.call<DeploymentJson>("GET", `/v13/deployments/${id}`));
  }
  async rollback(projectId: string, deploymentId: string) {
    await this.call("POST", `/v9/projects/${projectId}/rollback/${deploymentId}`);
  }
  async productionUrl(projectId: string) {
    const j = await this.call<{
      targets?: { production?: { alias?: string[]; url?: string } };
      alias?: { domain: string }[];
    }>("GET", `/v9/projects/${projectId}`);
    const domain = j.targets?.production?.alias?.[0] ?? j.alias?.[0]?.domain ?? j.targets?.production?.url;
    if (!domain) throw new Error("Vercel project has no production domain");
    return domain.startsWith("http") ? domain : `https://${domain}`;
  }
}

/** Polls until a deployment is READY or failed. */
export async function waitForReady(
  api: VercelApi,
  id: string,
  opts: { timeoutMs?: number; intervalMs?: number; signal?: AbortSignal } = {},
): Promise<Deployment> {
  const deadline = Date.now() + (opts.timeoutMs ?? 15 * 60_000);
  for (;;) {
    const d = await api.getDeployment(id);
    if (d.state === "READY" || d.state === "ERROR" || d.state === "CANCELED") return d;
    if (Date.now() > deadline) throw new Error(`Deployment ${id} was not ready in time`);
    if (opts.signal?.aborted) throw new Error("Stopped by the kill switch");
    await new Promise((r) => setTimeout(r, opts.intervalMs ?? 5000));
  }
}
