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
  type CheckSummary,
  type Deployment,
  type FileChange,
  type GitHubApi,
  type PullRequest,
  type RepoRef,
  type MockGitHubState,
  type MockVercelState,
  type VercelApi,
} from "@autopilot/connectors";
import { flag } from "../env";
import { changeCode, currentToolLog, type ToolOutcome, type ToolStep } from "../runtime/tool-log";

export interface SitePlatform {
  connector: GitHubVercelConnector;
  github: GitHubApi;
  vercel: VercelApi;
  repo: RepoRef;
  productionUrl: string;
  mock: boolean;
}

type StepFor = (args: unknown[]) => ToolStep;
interface LoggedCall {
  step: StepFor;
  after?: (out: unknown) => ToolOutcome;
}

/**
 * Wraps the named methods of an API so every real call writes one tool_call event on the Agent Floor.
 * A proxy keeps the original object intact (instanceof, mock helpers); with no job running, nothing is written.
 */
function logCalls<T extends object>(api: T, calls: Record<string, LoggedCall>): T {
  return new Proxy(api, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      const logged = typeof prop === "string" ? calls[prop] : undefined;
      if (!logged || typeof value !== "function") return value;
      const method = value as (...a: unknown[]) => Promise<unknown>;
      return (...args: unknown[]) => {
        const call = () => method.apply(target, args);
        const tools = currentToolLog();
        return tools ? tools.run(logged.step(args), call, logged.after) : call();
      };
    },
  });
}

const shortSha = (sha: string) => sha.slice(0, 7);

/** Every GitHub step the owner sees: the branch, the commit with its code, the pull request, the merge. */
function loggedGitHub(api: GitHubApi, repo: RepoRef): GitHubApi {
  const name = `${repo.owner}/${repo.repo}`;
  const pr = (n: unknown) => `${name}#${String(n)}`;
  return logCalls(api, {
    createBranch: {
      step: (a) => ({
        connector: "github",
        action: "create branch",
        target: String(a[1]),
        message: `Created a branch on GitHub for this change: ${String(a[1])}`,
        failMessage: "That branch name is already taken on GitHub, so another name is needed",
      }),
    },
    commitFiles: {
      step: (a) => {
        const files = (a[3] ?? []) as FileChange[];
        return {
          connector: "github",
          action: "commit files",
          target: String(a[1]),
          message: `Wrote ${files.length} file${files.length === 1 ? "" : "s"} and saved the change to GitHub`,
          failMessage: "Could not save the changed files to GitHub",
          detail: files.map((f) => f.path).join(", "),
          code: changeCode(files),
        };
      },
    },
    openPullRequest: {
      step: (a) => ({
        connector: "github",
        action: "open pull request",
        target: String((a[1] as { head?: string } | undefined)?.head ?? name),
        message: "Opened a pull request on GitHub with the change",
        failMessage: "Could not open the pull request on GitHub",
      }),
      after: (out) => ({ target: pr((out as PullRequest).number) }),
    },
    commentOnPullRequest: {
      step: (a) => ({
        connector: "github",
        action: "comment on pull request",
        target: pr(a[1]),
        message: "Left a note on the pull request explaining what happened",
      }),
    },
    checks: {
      step: (a) => ({
        connector: "github",
        action: "read checks",
        target: shortSha(String(a[1])),
        message: "Read the test results from GitHub",
        failMessage: "Could not read the test results from GitHub",
      }),
      after: (out) => {
        const c = out as CheckSummary;
        return { detail: `${c.completed} of ${c.total} finished, ${c.failed} failed` };
      },
    },
    mergeable: {
      step: (a) => ({
        connector: "github",
        action: "read the merge rules",
        target: pr(a[1]),
        message: "Checked whether GitHub allows this change to be merged",
      }),
      after: (out) => {
        const m = out as { ok: boolean; reason?: string };
        return { detail: m.ok ? "the merge is allowed" : (m.reason ?? "the merge is not allowed yet") };
      },
    },
    merge: {
      step: (a) => ({
        connector: "github",
        action: "merge",
        target: pr(a[1]),
        message: "Merged the pull request, so the change goes to the live site",
        failMessage: "Could not merge the pull request on GitHub",
      }),
    },
    revert: {
      step: (a) => ({
        connector: "github",
        action: "revert",
        target: pr(a[1]),
        message: "Opened a pull request that undoes the change",
        failMessage: "Could not open the pull request that undoes the change",
      }),
    },
    createCheckRun: {
      step: (a) => ({
        connector: "github",
        action: "write a check result",
        target: shortSha(String((a[1] as { sha?: string } | undefined)?.sha ?? "")),
        message: "Wrote our check result on the pull request",
      }),
    },
  });
}

/** Every Vercel step: waiting for the preview, reading the deploy state, rolling back. */
function loggedVercel(api: VercelApi): VercelApi {
  const stateOf = (out: unknown) => {
    const list = out as Deployment[];
    return { detail: list[0] ? `the build is ${list[0].state}` : "no build yet" };
  };
  return logCalls(api, {
    listDeployments: {
      step: (a) => {
        const q = (a[1] ?? {}) as { target?: string; sha?: string };
        const live = q.target === "production";
        return {
          connector: "vercel",
          action: live ? "read the deploy state" : "wait for the preview",
          target: q.sha ? shortSha(q.sha) : (q.target ?? "preview"),
          message: live
            ? "Checked with Vercel whether the new version is live"
            : "Checked with Vercel whether the preview is ready",
          failMessage: live
            ? "Could not read the deploy state from Vercel"
            : "Could not read the preview state from Vercel",
          sample: live ? "vercel:production" : "vercel:preview",
        };
      },
      after: stateOf,
    },
    getDeployment: {
      step: (a) => ({
        connector: "vercel",
        action: "read the deploy state",
        target: String(a[0]),
        message: "Read the deploy state from Vercel",
        failMessage: "Could not read the deploy state from Vercel",
        sample: "vercel:deployment",
      }),
      after: (out) => ({ detail: `the build is ${(out as Deployment).state}` }),
    },
    rollback: {
      step: (a) => ({
        connector: "vercel",
        action: "roll back",
        target: String(a[1]),
        message: "Pointed the live site back at the version from before the change",
        failMessage: "Could not point the live site back at the earlier version",
      }),
    },
  });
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
      const loggedGh = loggedGitHub(github, repo);
      const loggedVc = loggedVercel(vercel);
      const connector = new GitHubVercelConnector({
        github: loggedGh,
        vercel: loggedVc,
        repo,
        vercelProjectId: "prj_mock",
        appUrl,
        pollMs: 50,
        previewTimeoutMs: 30_000,
      });
      return {
        connector,
        github: loggedGh,
        vercel: loggedVc,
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
  const loggedGh = loggedGitHub(github, repo);
  const loggedVc = loggedVercel(vercel);
  const connector = new GitHubVercelConnector({
    github: loggedGh,
    vercel: loggedVc,
    repo,
    vercelProjectId: vmeta.project_id,
    appUrl: process.env.APP_URL ?? "",
  });
  return {
    connector,
    github: loggedGh,
    vercel: loggedVc,
    repo,
    productionUrl: await vercel.productionUrl(vmeta.project_id),
    mock: false,
  };
}
