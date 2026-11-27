// T02 and C11 pre merge SEO guard (spec sections 14 and 15): a pull request from the client's own developers
// is tested on its Vercel preview against production before it merges. One plain English comment lists
// what would break (noindex added, lost canonical, removed schema, deleted pages without redirects) and a
// GitHub check run passes or fails the pull request.
import { judge, type JudgeCheck } from "@autopilot/agents";
import {
  GitHubRest,
  MockGitHub,
  type Deployment,
  type GitHubApi,
  type PullRequest,
  type RepoRef,
} from "@autopilot/connectors";
import type { CrawlPage } from "@autopilot/core";
import type { JobContext } from "../../runtime/context";
import { sleep } from "../../runtime/sleep";
import { Renderer } from "../../sense/lens";
import { fetchText, measurePage } from "../../ship/measure";
import { NotConnectedError, platformFor } from "../../ship/platform";
import { pathForFile } from "../fix";

export const CHECK_NAME = "Autopilot SEO guard";
const MAX_PATHS = 8;
const PREVIEW_WAIT_MS = Number(process.env.PR_GUARD_PREVIEW_WAIT_MS ?? 10 * 60_000);

export interface ChangedFile {
  path: string;
  removed: boolean;
}

/**
 * Files a pull request changes. GitHubApi has no such method, so this reads the pull request files
 * endpoint with the app's installation token (real GitHub) or compares branches (mock). Null when unknown.
 */
export async function changedFiles(
  github: GitHubApi,
  repo: RepoRef,
  pr: PullRequest,
): Promise<ChangedFile[] | null> {
  if (github instanceof MockGitHub) {
    const head = github.branches.get(pr.head);
    const base = head?.forkedFrom ?? github.branches.get(pr.base)?.files;
    if (!head || !base) return null;
    const out: ChangedFile[] = [];
    for (const [p, c] of head.files) if (base.get(p) !== c) out.push({ path: p, removed: false });
    for (const p of base.keys()) if (!head.files.has(p)) out.push({ path: p, removed: true });
    return out;
  }
  if (github instanceof GitHubRest) {
    const token = await github.cloneToken();
    const out: ChangedFile[] = [];
    for (let page = 1; page <= 3; page++) {
      const res = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/pulls/${pr.number}/files?per_page=100&page=${page}`,
        {
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/vnd.github+json",
            "x-github-api-version": "2022-11-28",
          },
        },
      );
      if (!res.ok) return out.length ? out : null;
      const files = (await res.json()) as { filename: string; status: string }[];
      out.push(...files.map((f) => ({ path: f.filename, removed: f.status === "removed" })));
      if (files.length < 100) break;
    }
    return out;
  }
  return null;
}

const jsonldCount = (p: CrawlPage | null) => (p ? (p.rendered ?? p.raw).jsonld.length : 0);

/** Guard checks the Judge does not word for a pull request: removed schema and deleted pages. */
export function guardChecks(
  pairs: { path: string; before: CrawlPage | null; after: CrawlPage; deleted: boolean }[],
): JudgeCheck[] {
  const checks: JudgeCheck[] = [];
  for (const { path, before, after, deleted } of pairs) {
    const b = jsonldCount(before);
    const a = jsonldCount(after);
    if (before && before.status < 400 && after.status < 400) {
      checks.push({
        name: `Structured data kept: ${path}`,
        before: b,
        after: a,
        passed: !(b > 0 && a === 0),
        detailPlain:
          b > 0 && a === 0
            ? `The change removes the structured data (schema) from ${path}.`
            : "Structured data is in place.",
      });
    }
    if (deleted) {
      const gone = after.status === 404 || after.status === 410;
      checks.push({
        name: `Deleted page redirects: ${path}`,
        before: before?.status ?? null,
        after: after.status,
        passed: !gone,
        detailPlain: gone
          ? `${path} is deleted and nothing redirects it, so visitors and Google hit a dead end.`
          : "The deleted page redirects to a live page.",
      });
    }
  }
  return checks;
}

export function guardComment(prNumber: number, failed: JudgeCheck[]): string {
  const lines = failed.map((c) => `* ${c.detailPlain}`);
  return [
    `Autopilot SEO guard checked pull request #${prNumber} on its preview and found ${failed.length} problem${failed.length === 1 ? "" : "s"} that would hurt search or AI visibility:`,
    "",
    ...lines,
    "",
    "Please fix these before merging. If a change is intended, say so here and the owner can approve it.",
  ].join("\n");
}

async function findPreview(
  vercel: { listDeployments: (p: string, q: { sha?: string; target?: "preview" }) => Promise<Deployment[]> },
  projectId: string,
  sha: string,
  mock: boolean,
  signal: AbortSignal,
): Promise<Deployment | null> {
  const deadline = Date.now() + (mock ? Math.min(PREVIEW_WAIT_MS, 30_000) : PREVIEW_WAIT_MS);
  for (;;) {
    const [d] = await vercel.listDeployments(projectId, { sha, target: "preview" });
    if (d && d.state !== "QUEUED" && d.state !== "BUILDING") return d;
    if (Date.now() > deadline) return d ?? null;
    await sleep(mock ? 200 : 10_000, signal);
  }
}

export async function prGuardGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("pr_guard needs a site");
  const input = ctx.msg.input as { pr_number?: number; head_sha?: string };
  if (!input.pr_number || !input.head_sha) throw new Error("pr_guard needs pr_number and head_sha");

  let platform;
  try {
    platform = await platformFor(db, site.id);
  } catch (err) {
    if (err instanceof NotConnectedError) {
      await e.status("Judge", "blocked", `Judge cannot check pull requests yet: ${err.message}`, {
        blockedBy: err.connection,
      });
      return { blocked: err.connection };
    }
    throw err;
  }
  const { github, vercel, repo } = platform;
  const pr = await github.getPullRequest(repo, input.pr_number);
  if (pr.headSha !== input.head_sha)
    return { skipped: "a newer commit is on the pull request and will be checked" };

  await e.status("Judge", "working", `Checking pull request #${pr.number} before it merges`, {
    progress: 0.1,
  });
  const { data: vc } = await db
    .from("connections")
    .select("meta")
    .eq("site_id", site.id)
    .eq("type", "vercel")
    .maybeSingle();
  const projectId = (vc?.meta as { project_id?: string } | null)?.project_id ?? "prj_mock";
  const preview = await findPreview(vercel, projectId, input.head_sha, platform.mock, signal);
  const sha = input.head_sha;

  if (!preview || preview.state !== "READY") {
    const failedBuild = preview?.state === "ERROR";
    const summary = failedBuild
      ? "The preview build failed, so the SEO guard could not test the pages."
      : "No preview deployment was found for this commit, so the SEO guard could not test the pages.";
    await github.createCheckRun(repo, {
      sha,
      name: CHECK_NAME,
      conclusion: failedBuild ? "failure" : "neutral",
      title: failedBuild ? "Preview build failed" : "No preview to test",
      summary,
    });
    await e.status("Judge", "idle", summary);
    return { conclusion: failedBuild ? "failure" : "neutral", preview: null };
  }

  const files = await changedFiles(github, repo, pr);
  const deletedPaths = new Set(
    (files ?? []).filter((f) => f.removed && f.path.endsWith(".html")).map((f) => pathForFile(f.path)),
  );
  let paths: string[];
  if (files) {
    paths = ["/", ...files.filter((f) => f.path.endsWith(".html")).map((f) => pathForFile(f.path))];
  } else {
    const { data: top } = await db
      .from("pages")
      .select("path")
      .eq("site_id", site.id)
      .eq("status_code", 200)
      .order("inbound_links", { ascending: false })
      .limit(5);
    paths = ["/", ...(top ?? []).map((p) => String(p.path))];
  }
  paths = Array.from(new Set(paths)).slice(0, MAX_PATHS);

  const prod = platform.productionUrl.replace(/\/$/, "");
  const prev = preview.url.replace(/\/$/, "");
  const renderer = new Renderer();
  const pairs: { path: string; before: CrawlPage | null; after: CrawlPage; deleted: boolean }[] = [];
  try {
    for (const path of paths) {
      const before = await measurePage(renderer, prod + path, signal);
      const after = await measurePage(renderer, prev + path, signal);
      pairs.push({
        path,
        before: before.page.status < 400 ? before.page : null,
        after: after.page,
        deleted: deletedPaths.has(path),
      });
    }
  } finally {
    await renderer.close();
  }

  const robotsChanged = (files ?? []).some((f) => /(^|\/)robots\.txt$/.test(f.path));
  const report = await judge({
    siteUrl: `${prod}/`,
    // A page deleted on purpose is judged by the redirect check below, not as a broken page.
    pairs: pairs
      .filter((p) => !(p.deleted && p.after.status >= 400))
      .map(({ path, before, after }) => ({ path, before, after })),
    robots: robotsChanged
      ? {
          before: await fetchText(`${prod}/robots.txt`, signal),
          after: await fetchText(`${prev}/robots.txt`, signal),
        }
      : undefined,
  });
  const checks = [...report.checks, ...guardChecks(pairs)];
  const failed = checks.filter((c) => !c.passed);
  const passed = failed.length === 0;

  if (!passed) await github.commentOnPullRequest(repo, pr.number, guardComment(pr.number, failed));
  await github.createCheckRun(repo, {
    sha,
    name: CHECK_NAME,
    conclusion: passed ? "success" : "failure",
    title: passed
      ? `Passed ${checks.length} SEO checks`
      : `${failed.length} SEO problem${failed.length === 1 ? "" : "s"} found`,
    summary: passed
      ? `Tested ${paths.join(", ")} on the preview. Nothing would hurt search or AI visibility.`
      : failed.map((c) => c.detailPlain).join("\n"),
  });
  if (passed) {
    await e.status("Judge", "idle", `Pull request #${pr.number} passed the SEO guard`, {
      payload: { phase: "done", pr: pr.number },
      lastChange: { label: `PR #${pr.number} checked`, href: pr.url },
    });
  } else {
    await e.emit(
      "Judge",
      "error",
      `Pull request #${pr.number} would hurt SEO: ${failed.map((c) => c.detailPlain).join(" ")}`,
      {
        state: "idle",
        payload: { pr: pr.number, checks: failed },
        lastChange: { label: `PR #${pr.number} flagged`, href: pr.url },
      },
    );
  }
  return { conclusion: passed ? "success" : "failure", paths, failed: failed.map((c) => c.name) };
}
