// GitHub + Vercel connector (spec sections 8 and 10): every change is a pull request with a preview,
// merged only when branch protection allows, then watched on the production deployment.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ChangeRequest, PreviewResult, PublishResult, SiteConnector } from "@autopilot/core";
import { TIER_LABEL, stripDashes } from "@autopilot/core";
import type { FileChange, GitHubApi, RepoRef } from "../github/types";
import { fixBranchName } from "../github/types";
import type { Deployment, VercelApi } from "../vercel/types";

export interface CodeChangePayload {
  ruleId: string;
  ruleName: string;
  files: FileChange[];
  commitMessage?: string;
  before?: { botWords?: number; perf?: number; schemaErrors?: number };
}

export interface GitHubVercelConfig {
  github: GitHubApi;
  vercel: VercelApi;
  repo: RepoRef;
  vercelProjectId: string;
  appUrl: string; // dashboard base for the rollback link
  previewTimeoutMs?: number;
  pollMs?: number;
}

/** Thrown when branch protection or checks do not allow a merge yet. Courier waits; it never bypasses. */
export class MergeBlockedError extends Error {
  override name = "MergeBlockedError";
}

const TEMPLATE_PATH = fileURLToPath(new URL("../../github/templates/pr.md", import.meta.url));
let template: string | null = null;

export function renderPrBody(vars: Record<string, string | number | undefined>): string {
  template ??= readFileSync(TEMPLATE_PATH, "utf8");
  return stripDashes(
    template.replace(/\{(\w+)\}/g, (_, k: string) =>
      vars[k] === undefined || vars[k] === "" ? "n/a" : String(vars[k]),
    ),
  );
}

export interface LiveRef {
  pr: number;
  mergeSha: string;
  deploymentId: string;
  previousDeploymentId: string | null;
}

export class GitHubVercelConnector implements SiteConnector {
  readonly kind = "github_vercel";
  readonly capabilities = {
    readPage: true,
    changeCode: true,
    changeContent: false,
    changeDb: false,
    preview: true,
    rollback: true,
  };

  constructor(private readonly cfg: GitHubVercelConfig) {}

  async healthCheck() {
    const problems: string[] = [];
    try {
      await this.cfg.github.defaultBranch(this.cfg.repo);
    } catch (e) {
      problems.push(`GitHub: ${(e as Error).message}`);
    }
    try {
      await this.cfg.vercel.productionUrl(this.cfg.vercelProjectId);
    } catch (e) {
      problems.push(`Vercel: ${(e as Error).message}`);
    }
    return { ok: problems.length === 0, problems };
  }

  async readPage(url: string) {
    const res = await fetch(url, { redirect: "follow" });
    return { html: await res.text(), source: "http" as const };
  }

  private async findDeployment(q: { sha: string; target: "production" | "preview" }): Promise<Deployment> {
    const deadline = Date.now() + (this.cfg.previewTimeoutMs ?? 15 * 60_000);
    for (;;) {
      const [d] = await this.cfg.vercel.listDeployments(this.cfg.vercelProjectId, {
        sha: q.sha,
        target: q.target,
        limit: 5,
      });
      if (d && (d.state === "READY" || d.state === "ERROR" || d.state === "CANCELED")) return d;
      if (Date.now() > deadline)
        throw new Error(`No ${q.target} deployment became ready for ${q.sha.slice(0, 7)}`);
      await new Promise((r) => setTimeout(r, this.cfg.pollMs ?? 5000));
    }
  }

  async applyChange(req: ChangeRequest): Promise<PreviewResult> {
    if (req.kind !== "code") throw new Error(`GitHub connector cannot apply ${req.kind} changes`);
    const p = req.payload as CodeChangePayload;
    if (!p?.files?.length) throw new Error("Change has no files");
    const { github, repo } = this.cfg;
    const base = await github.defaultBranch(repo);
    const baseSha = await github.branchSha(repo, base);
    let branch = fixBranchName(p.ruleId, req.titlePlain);
    try {
      await github.createBranch(repo, branch, baseSha);
    } catch {
      branch = `${branch}-${Date.now().toString(36).slice(-4)}`;
      await github.createBranch(repo, branch, baseSha);
    }
    const headSha = await github.commitFiles(
      repo,
      branch,
      p.commitMessage ?? `Fix: ${req.titlePlain} (${p.ruleId})`,
      p.files,
    );
    const vars = {
      plain_title: req.titlePlain,
      rule_id: p.ruleId,
      rule_name: p.ruleName,
      tier: TIER_LABEL[req.tier],
      agent: req.agent,
      problem_in_plain_words: req.whyPlain,
      evidence_links: req.evidence.urls.slice(0, 5).join(", "),
      file_list: p.files.map((f) => `- \`${f.path}\`${f.content === null ? " (deleted)" : ""}`).join("\n"),
      preview_url: "being built",
      before_words: p.before?.botWords,
      before_perf: p.before?.perf,
      before_schema: p.before?.schemaErrors,
      rollback_link: `${this.cfg.appUrl.replace(/\/$/, "")}/changes`,
    };
    const pr = await github.openPullRequest(repo, {
      title: `Fix: ${req.titlePlain}`,
      body: renderPrBody(vars),
      head: branch,
      base,
    });
    const preview = await this.findDeployment({ sha: headSha, target: "preview" });
    if (preview.state !== "READY") {
      // Say what the build printed, so the owner reads the cause instead of "it failed".
      const cause = await this.cfg.vercel.buildError?.(preview.id).catch(() => null);
      throw new Error(
        cause
          ? `The preview build failed: ${cause}`
          : `The preview build failed (${preview.state}). See the pull request checks.`,
      );
    }
    await github.updatePullRequestBody(repo, pr.number, renderPrBody({ ...vars, preview_url: preview.url }));
    return { draftRef: String(pr.number), previewUrl: preview.url };
  }

  /** Updates the test results table once the Judge has run. */
  async reportJudge(
    draftRef: string,
    results: { after_words?: number; after_perf?: number; after_schema?: number; visual_diff_link?: string },
  ) {
    const pr = await this.cfg.github.getPullRequest(this.cfg.repo, Number(draftRef));
    let body = pr.body;
    const cells: [string, unknown][] = [
      ["Bot readable words", results.after_words],
      ["Lighthouse performance", results.after_perf],
      ["Schema errors", results.after_schema],
    ];
    for (const [label, value] of cells) {
      if (value === undefined) continue;
      body = body.replace(new RegExp(`(\\| ${label} \\| [^|]* \\| )[^|]*( \\|)`), `$1${String(value)}$2`);
    }
    if (results.visual_diff_link)
      body = body.replace(/(\| Visual diff \| \| )[^|]*( \|)/, `$1${results.visual_diff_link}$2`);
    await this.cfg.github.updatePullRequestBody(this.cfg.repo, pr.number, body);
  }

  async publish(draftRef: string): Promise<PublishResult> {
    const { github, vercel, repo, vercelProjectId } = this.cfg;
    const number = Number(draftRef);
    const m = await github.mergeable(repo, number);
    if (!m.ok) throw new MergeBlockedError(m.reason ?? "Branch protection does not allow a merge yet");
    const [previous] = await vercel.listDeployments(vercelProjectId, { target: "production", limit: 1 });
    const { sha } = await github.merge(repo, number);
    const prod = await this.findDeployment({ sha, target: "production" });
    if (prod.state !== "READY")
      throw new Error(
        `The production build failed (${prod.state}). Production still serves the previous version.`,
      );
    const live: LiveRef = {
      pr: number,
      mergeSha: sha,
      deploymentId: prod.id,
      previousDeploymentId: previous?.id ?? null,
    };
    return {
      liveRef: JSON.stringify(live),
      url: await vercel.productionUrl(vercelProjectId),
      deployId: prod.id,
    };
  }

  async rollback(liveRef: string): Promise<void> {
    const live = JSON.parse(liveRef) as LiveRef;
    if (!live.previousDeploymentId)
      throw new Error("There is no earlier production deployment to roll back to");
    await this.cfg.vercel.rollback(this.cfg.vercelProjectId, live.previousDeploymentId);
    // Production is restored first and that is the part that matters. The revert pull request only
    // brings the main branch back in line, so if it cannot be opened the site is still safe and
    // saying "rollback failed" would be false: it would send somebody to fix a site that is fine
    // while the branch, which is the actual problem, goes unmentioned.
    try {
      await this.cfg.github.revert(this.cfg.repo, live.pr);
    } catch (err) {
      throw new RevertBranchError(
        `The live site is back on the version from before the change. The branch was not put back, so the next deploy would bring the change again: ${(err as Error).message}`,
      );
    }
  }
}

/**
 * The live site was restored but the branch was not.
 *
 * Separate from an ordinary failure because the two need different handling: nobody has to rush to
 * the site, and somebody does have to tidy the branch before the next deploy puts it all back.
 */
export class RevertBranchError extends Error {
  readonly siteIsSafe = true;
  constructor(message: string) {
    super(message);
    this.name = "RevertBranchError";
  }
}
