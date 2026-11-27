// Picks the connector for a site from its connections (spec section 8). Real GitHub App and Vercel
// when their keys exist; otherwise the local mock platform (BLOCKERS.md), which serves a copy of
// tests/fixtures/test-site so the whole bug to live flow runs without any account.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "@autopilot/core";
import {
  GitHubRest,
  GitHubVercelConnector,
  MockGitHub,
  MockVercel,
  VercelRest,
  type GitHubApi,
  type RepoRef,
  type MockGitHubState,
  type MockVercelState,
  type VercelApi,
} from "@autopilot/connectors";
import { flag } from "../env";

export interface SitePlatform {
  connector: GitHubVercelConnector;
  github: GitHubApi;
  vercel: VercelApi;
  repo: RepoRef;
  productionUrl: string;
  mock: boolean;
}

const REPO_ROOT = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));
const mocks = new Map<string, Promise<SitePlatform & { mockGitHub: MockGitHub; mockVercel: MockVercel }>>();

function readTree(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name !== "README.md") out.set(relative(dir, p).split("\\").join("/"), readFileSync(p, "utf8"));
    }
  };
  walk(dir);
  return out;
}

/**
 * The mock platform for a site, created once per worker process. The first site gets MOCK_VERCEL_PORT;
 * any other site gets a free port. With MOCK_STATE_DIR (local demo), the repo and deployments are saved
 * after every change and restored on the next start, so approvals and rollbacks keep working.
 */
export function mockPlatform(siteId: string, appUrl = process.env.APP_URL ?? "http://localhost:3000") {
  let p = mocks.get(siteId);
  if (!p) {
    const port = mocks.size === 0 ? Number(process.env.MOCK_VERCEL_PORT ?? 0) : 0;
    p = (async () => {
      const dir = resolve(REPO_ROOT, process.env.MOCK_SITE_DIR ?? "tests/fixtures/test-site");
      const files = readTree(dir);
      const github = new MockGitHub({
        files: Object.fromEntries(files),
        requiredReviews: Number(process.env.MOCK_REQUIRED_REVIEWS ?? 0),
      });
      const vercel = new MockVercel();
      const stateDir = process.env.MOCK_STATE_DIR ? resolve(REPO_ROOT, process.env.MOCK_STATE_DIR) : null;
      const stateFile = stateDir ? join(stateDir, `${siteId}.json`) : null;
      const saved =
        stateFile && existsSync(stateFile)
          ? (JSON.parse(readFileSync(stateFile, "utf8")) as {
              github: MockGitHubState;
              vercel: MockVercelState;
            })
          : null;
      if (saved) github.restore(saved.github);
      await vercel.attach(github, files, port, saved?.vercel);
      if (stateDir && stateFile) {
        mkdirSync(stateDir, { recursive: true });
        let timer: NodeJS.Timeout | undefined;
        const save = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            writeFileSync(
              stateFile,
              JSON.stringify({ github: github.snapshot(), vercel: vercel.snapshot() }),
            );
          }, 200);
        };
        github.on(save);
        vercel.onChange = save;
        save();
      }
      const repo = { owner: "test-site", repo: "interior-design" };
      const connector = new GitHubVercelConnector({
        github,
        vercel,
        repo,
        vercelProjectId: "prj_mock",
        appUrl,
        pollMs: 50,
        previewTimeoutMs: 30_000,
      });
      return {
        connector,
        github,
        vercel,
        repo,
        productionUrl: vercel.productionOrigin,
        mock: true,
        mockGitHub: github,
        mockVercel: vercel,
      };
    })();
    mocks.set(siteId, p);
  }
  return p;
}

/** Test helper: stop every mock server. */
export async function closeMockPlatforms() {
  for (const p of mocks.values()) await (await p).mockVercel.close();
  mocks.clear();
}

const MISSING: Record<string, string> = {
  github: "Connect GitHub so Courier can open pull requests",
  vercel: "Connect Vercel so Courier can watch deploys and roll back",
  database: "Connect your content database so Scribe can publish posts",
};

export class NotConnectedError extends Error {
  override name = "NotConnectedError";
  constructor(
    readonly connection: string,
    message = MISSING[connection] ?? `Connect ${connection}`,
  ) {
    super(message);
  }
}

export async function platformFor(db: Db, siteId: string): Promise<SitePlatform> {
  const useMock = flag("GITHUB_MOCK") || flag("VERCEL_MOCK");
  if (useMock) return mockPlatform(siteId);

  const { data: rows } = await db
    .from("connections")
    .select("type, status, meta, vault_secret_id")
    .eq("site_id", siteId)
    .in("type", ["github", "vercel"]);
  const gh = rows?.find((r) => r.type === "github" && r.status === "connected");
  const vc = rows?.find((r) => r.type === "vercel" && r.status === "connected");
  const appId = process.env.GITHUB_APP_ID;
  const key = process.env.GITHUB_APP_PRIVATE_KEY;
  if (!gh || !appId || !key) throw new NotConnectedError("github");
  const meta = gh.meta as { owner: string; repo: string; installation_id: string | number };
  const github = new GitHubRest({ appId, privateKey: key, installationId: String(meta.installation_id) });

  let token = process.env.VERCEL_TOKEN;
  if (vc?.vault_secret_id) {
    const { data } = await db.rpc("read_secret", { _id: vc.vault_secret_id });
    if (typeof data === "string" && data) token = data;
  }
  if (!vc || !token) throw new NotConnectedError("vercel");
  const vmeta = vc.meta as { project_id: string; team_id?: string };
  const vercel = new VercelRest(token, vmeta.team_id);
  const repo = { owner: meta.owner, repo: meta.repo };
  const connector = new GitHubVercelConnector({
    github,
    vercel,
    repo,
    vercelProjectId: vmeta.project_id,
    appUrl: process.env.APP_URL ?? "",
  });
  return {
    connector,
    github,
    vercel,
    repo,
    productionUrl: await vercel.productionUrl(vmeta.project_id),
    mock: false,
  };
}
