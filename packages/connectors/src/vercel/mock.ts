// Local stand in for Vercel (VERCEL_MOCK=1): every commit on a branch becomes a preview deployment and
// every merge to the default branch becomes production. Each deployment serves the repo's static files
// over HTTP on its own port, so the Judge and Sentinel test real pages without a Vercel account.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { MockGitHub } from "../github/mock";
import type { Deployment, VercelApi } from "./types";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  xml: "application/xml",
  txt: "text/plain; charset=utf-8",
  json: "application/json",
  css: "text/css",
  js: "text/javascript",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
};

interface MockDeployment extends Deployment {
  files: Map<string, string>;
  server: Server;
}

function resolveFile(
  files: Map<string, string>,
  path: string,
): { body: string; type: string; status: number } {
  const clean = decodeURIComponent(path.split("?")[0]!).replace(/^\/+/, "");
  const candidates =
    clean === "" ? ["index.html"] : [clean, `${clean}.html`, `${clean.replace(/\/$/, "")}/index.html`];
  for (const c of candidates) {
    const body = files.get(c);
    if (body !== undefined)
      return { body, type: TYPES[c.split(".").pop() ?? ""] ?? "application/octet-stream", status: 200 };
  }
  return { body: files.get("404.html") ?? "Not found", type: TYPES.html!, status: 404 };
}

export class MockVercel implements VercelApi {
  readonly deployments: MockDeployment[] = [];
  private production: MockDeployment | null = null;
  private productionServer: Server | null = null;
  productionOrigin = "";
  private seq = 0;

  /** Deploys the default branch as production and listens to the GitHub mock for previews and merges. */
  async attach(github: MockGitHub, projectFiles: Map<string, string>, productionPort = 0) {
    this.productionServer = createServer((req, res) => {
      const d = this.production;
      if (!d) {
        res.writeHead(503).end("No production deployment");
        return;
      }
      const f = resolveFile(d.files, req.url ?? "/");
      res.writeHead(f.status, { "content-type": f.type, "x-vercel-id": `mock::${d.id}` }).end(f.body);
    });
    await new Promise<void>((r) => this.productionServer!.listen(productionPort, "127.0.0.1", () => r()));
    this.productionOrigin = `http://127.0.0.1:${(this.productionServer.address() as AddressInfo).port}`;
    const first = await this.deploy(projectFiles, "production", github.main, "initial");
    this.production = first;
    github.on((e) => {
      if (e.type === "commit" && e.branch !== github.main)
        void this.deploy(e.files, "preview", e.branch, e.sha);
      if (e.type === "merge") {
        void this.deploy(e.files, "production", e.base, e.sha).then((d) => {
          this.production = d;
        });
      }
    });
  }

  private async deploy(
    files: Map<string, string>,
    target: "production" | "preview",
    branch: string,
    sha: string,
  ) {
    const snapshot = new Map(files);
    const server = createServer((req, res) => {
      const f = resolveFile(snapshot, req.url ?? "/");
      res.writeHead(f.status, { "content-type": f.type }).end(f.body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    const d: MockDeployment = {
      id: `dpl_mock_${++this.seq}`,
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      state: snapshot.has("BUILD_FAIL") ? "ERROR" : "READY",
      target,
      sha,
      branch,
      createdAt: Date.now() + this.seq,
      files: snapshot,
      server,
    };
    this.deployments.push(d);
    return d;
  }

  private strip = (d: MockDeployment): Deployment => ({
    id: d.id,
    url: d.url,
    state: d.state,
    target: d.target,
    sha: d.sha,
    branch: d.branch,
    createdAt: d.createdAt,
  });

  async listDeployments(
    _projectId: string,
    q: { target?: "production" | "preview"; sha?: string; branch?: string; limit?: number },
  ) {
    return this.deployments
      .filter(
        (d) =>
          (!q.target || d.target === q.target) &&
          (!q.sha || d.sha === q.sha) &&
          (!q.branch || d.branch === q.branch),
      )
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, q.limit ?? 20)
      .map(this.strip);
  }
  async getDeployment(id: string) {
    const d = this.deployments.find((x) => x.id === id);
    if (!d) throw new Error(`deployment ${id} not found`);
    return this.strip(d);
  }
  async rollback(_projectId: string, deploymentId: string) {
    const d = this.deployments.find((x) => x.id === deploymentId);
    if (!d) throw new Error(`deployment ${deploymentId} not found`);
    this.production = d;
  }
  async productionUrl() {
    return this.productionOrigin;
  }
  /** Which deployment production currently serves. */
  currentProductionId() {
    return this.production?.id ?? null;
  }
  async close() {
    for (const d of this.deployments) d.server.close();
    this.productionServer?.close();
  }
}
