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
  /** The line that explains a failed build, in the words the build printed. */
  buildError?(deploymentId: string): Promise<string | null>;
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

/**
 * The line of a build log that explains a failure. Build logs end with noise (exit codes, log file
 * paths), so the most specific real cause is picked: a module or dependency problem first, then any
 * error line, and the generic "Command ... exited with 1" only when nothing better was printed.
 */
export function pickBuildError(lines: string[]): string | null {
  const clean = lines
    // Build logs carry terminal colour codes; strip them without a control character in the pattern.
    .map((l) => l.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "").trim())
    .filter((l) => l.length > 0 && l.length < 400);
  const spawn = /^Error: \[BUILD_UTILS_SPAWN_\d+\]|exited with \d+$/;
  const noise = /^npm error (A complete log|For a full report|$)|_logs\/|^npm error\s*$/;
  const errorish = (l: string) =>
    /(^|\s)(error|failed|cannot find|not found|unable to)/i.test(l) && !noise.test(l);
  const best =
    clean.find((l) => /cannot find module|module not found|cannot resolve|peer dep|ERESOLVE/i.test(l)) ??
    clean.filter((l) => errorish(l) && !spawn.test(l)).pop() ??
    clean.filter(errorish).pop();
  return best ? best.slice(0, 200) : null;
}

export class VercelRest implements VercelApi {
  constructor(
    private readonly token: string,
    private readonly teamId?: string,
  ) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const sep = path.includes("?") ? "&" : "?";
    const res = await fetch(
      `https://api.vercel.com${path}${this.teamId ? `${sep}teamId=${this.teamId}` : ""}`,
      {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
  /**
   * Puts a known good deployment back in production.
   *
   * Vercel's own rollback endpoint only steps back to the deployment immediately before the current
   * one, and answers 402 for anything further back. Real rollbacks are almost never one step back:
   * by the time something is found to be wrong, other deploys have usually happened. Redeploying
   * the build we recorded as good puts exactly that code live however many deploys ago it was, and
   * leaves the history readable, because going back shows up as a deployment of its own.
   */
  async rollback(projectId: string, deploymentId: string) {
    await this.call("POST", "/v13/deployments", {
      name: projectId,
      project: projectId,
      target: "production",
      deploymentId,
      meta: { autopilotRollbackOf: deploymentId },
    });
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

  /** The most useful line of a failed build log, so the owner reads the cause instead of "it failed". */
  async buildError(deploymentId: string) {
    const events = await this.call<{ text?: string; payload?: { text?: string } }[]>(
      "GET",
      `/v3/deployments/${deploymentId}/events?limit=400`,
    ).catch(() => null);
    return pickBuildError(Array.isArray(events) ? events.map((e) => e.payload?.text ?? e.text ?? "") : []);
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
