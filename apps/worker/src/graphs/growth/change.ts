// The normal change path for growth agents (spec section 22): fixes row > connector.applyChange (branch,
// PR, preview) > Judge on the preview > approval gate or publish. Same steps as graphs/fix.ts, for changes
// that do not come from a fixer (Ledger's T04 fact sync).
import type { AgentName, Evidence, Fact, Tier } from "@autopilot/core";
import { effectiveTier, needsApproval } from "@autopilot/core";
import { judge } from "@autopilot/agents";
import type { JobContext } from "../../runtime/context";
import { Renderer } from "../../sense/lens";
import { fetchText, measurePage, visualDiff } from "../../ship/measure";
import type { SitePlatform } from "../../ship/platform";
import { pathForFile } from "../fix";

export interface CodeChange {
  agent: AgentName;
  issueId: string | null;
  ruleId: string;
  ruleName: string;
  tier: Tier;
  titlePlain: string;
  whyPlain: string;
  evidence: Evidence;
  files: { path: string; content: string | null }[];
  addedCopy: string[];
  facts: Fact[];
}

export type ChangeOutcome = "awaiting_approval" | "auto_approved" | "judge_failed";

export async function shipCodeChange(
  ctx: JobContext,
  platform: SitePlatform,
  c: CodeChange,
): Promise<{ fixId: string; outcome: ChangeOutcome; prUrl: string }> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("a change needs a site");
  const tier = effectiveTier(c.tier, site);
  const filesList = c.files.map((f) => f.path);
  const { data: fix, error } = await db
    .from("fixes")
    .insert({
      site_id: site.id,
      issue_id: c.issueId,
      agent: c.agent,
      tier,
      mode: "github",
      status: "drafting",
      kind: "code",
      title_plain: c.titlePlain,
      why_plain: c.whyPlain,
      payload: { files: filesList },
      diff_summary: {
        files: c.files.map((f) => ({
          path: f.path,
          additions: f.content?.split("\n").length ?? 0,
          deletions: f.content === null ? 1 : 0,
        })),
      },
    })
    .select("id")
    .single();
  if (error) throw new Error(`could not record the change: ${error.message}`);
  const fixId = fix.id as string;
  if (c.issueId) await db.from("issues").update({ status: "fixing" }).eq("id", c.issueId);
  await e.emit(c.agent, "change_proposed", `Proposed: ${c.titlePlain}`, {
    payload: { fix_id: fixId, files: filesList },
  });

  // Courier: branch, commit, pull request, preview.
  await e.handoff(c.agent, "Courier", "Courier is opening the pull request");
  await e.status("Courier", "working", "Opening a pull request and waiting for the preview");
  await e.emit("Courier", "tool_call", "GitHub: create branch, commit, open pull request", {
    payload: { files: filesList },
  });
  const preview = await platform.connector.applyChange({
    siteId: site.id,
    issueId: c.issueId ?? fixId,
    agent: c.agent,
    tier,
    titlePlain: c.titlePlain,
    whyPlain: c.whyPlain,
    evidence: c.evidence,
    kind: "code",
    payload: { ruleId: c.ruleId, ruleName: c.ruleName, files: c.files },
  });
  const pr = await platform.github.getPullRequest(platform.repo, Number(preview.draftRef));
  await db
    .from("fixes")
    .update({
      status: "testing",
      branch: pr.head,
      pr_url: pr.url,
      preview_url: preview.previewUrl ?? null,
      payload: { files: filesList, draftRef: preview.draftRef },
    })
    .eq("id", fixId);
  await e.status("Courier", "idle", `PR #${pr.number} opened with a preview`, {
    lastChange: { label: `PR #${pr.number} opened`, href: pr.url },
  });

  // Judge: production against the preview on every changed page.
  await e.handoff("Courier", "Judge", "Judge is testing the preview");
  await e.status("Judge", "working", "Testing the preview against production", { progress: 0.1 });
  const renderer = new Renderer();
  try {
    const prod = platform.productionUrl.replace(/\/$/, "");
    const prev = (preview.previewUrl ?? platform.productionUrl).replace(/\/$/, "");
    const paths = [
      ...new Set(c.files.filter((f) => !f.path.endsWith(".txt")).map((f) => pathForFile(f.path))),
    ];
    if (!paths.length) paths.push("/");
    const pairs = [];
    let beforeLcp: number | null = null;
    let afterLcp: number | null = null;
    for (const path of paths) {
      const before = await measurePage(renderer, prod + path, signal);
      const after = await measurePage(renderer, prev + path, signal);
      if (path === paths[0]) {
        beforeLcp = before.lcpMs;
        afterLcp = after.lcpMs;
      }
      pairs.push({ path, before: before.page, after: after.page });
    }
    const ratio = await visualDiff(prod + paths[0], prev + paths[0]).catch(() => null);
    const { data: kit } = await db
      .from("brand_kits")
      .select("banned_claims")
      .eq("site_id", site.id)
      .maybeSingle();
    const robotsChanged = c.files.some((f) => /(^|\/)robots\.txt$/.test(f.path));
    const report = await judge({
      siteUrl: `${prod}/`,
      pairs,
      robots: robotsChanged
        ? {
            before: await fetchText(`${prod}/robots.txt`, signal),
            after: await fetchText(`${prev}/robots.txt`, signal),
          }
        : undefined,
      speed: { beforeLcpMs: beforeLcp, afterLcpMs: afterLcp },
      visualDiff: ratio === null ? undefined : { ratio, expectedVisualChange: false },
      facts: c.facts,
      bannedClaims: kit?.banned_claims ?? [],
      addedCopy: c.addedCopy,
    });
    const first = pairs[0]!;
    const words = (p: typeof first.after | null) => (p ? (p.bots?.googlebot ?? p.raw).wordCount : null);
    await db
      .from("fixes")
      .update({
        judge_report: report,
        before_metrics: { botWords: words(first.before), lcpMs: beforeLcp, paths },
        after_metrics: { botWords: words(first.after), lcpMs: afterLcp, visualDiff: ratio },
        status: report.passed ? "testing" : "failed",
      })
      .eq("id", fixId);
    await platform.connector.reportJudge(preview.draftRef, {
      after_words: words(first.after) ?? undefined,
      visual_diff_link: ratio === null ? undefined : `${Math.round(ratio * 1000) / 10}% of pixels changed`,
    });
    if (!report.passed) {
      await platform.github.commentOnPullRequest(
        platform.repo,
        Number(preview.draftRef),
        report.summaryPlain,
      );
      if (c.issueId) await db.from("issues").update({ status: "open" }).eq("id", c.issueId);
      await e.emit("Judge", "error", report.summaryPlain, {
        state: "idle",
        payload: { fix_id: fixId, checks: report.checks.filter((x) => !x.passed) },
      });
      return { fixId, outcome: "judge_failed", prUrl: pr.url };
    }
    await e.status("Judge", "idle", `Passed ${report.checks.length} checks on the preview`, {
      payload: { phase: "done", fix_id: fixId },
    });
  } finally {
    await renderer.close();
  }

  // Approval gate.
  if (needsApproval(tier, site)) {
    await db.from("fixes").update({ status: "awaiting_approval" }).eq("id", fixId);
    const { data: owners } = await db
      .from("org_members")
      .select("user_id")
      .eq("org_id", site.orgId)
      .in("role", ["owner", "admin", "approver"]);
    await db.from("approvals").insert({
      site_id: site.id,
      fix_id: fixId,
      channel: "dashboard",
      requested_to: (owners ?? []).map((o) => o.user_id),
    });
    if (c.issueId) await db.from("issues").update({ status: "awaiting_approval" }).eq("id", c.issueId);
    await e.emit("Judge", "waiting_approval", `Waiting for your approval: ${c.titlePlain}`, {
      state: "waiting_approval",
      payload: { fix_id: fixId },
    });
    return { fixId, outcome: "awaiting_approval", prUrl: pr.url };
  }
  await db.from("fixes").update({ status: "approved" }).eq("id", fixId);
  await db.rpc("request_job", {
    _site: site.id,
    _job_type: "publish",
    _input: { fix_id: fixId },
    _idempotency_key: `publish-${fixId}`,
  });
  await e.handoff("Judge", "Courier", "Change approved automatically, Courier will publish it");
  return { fixId, outcome: "auto_approved", prUrl: pr.url };
}
