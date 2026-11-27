// The normal change path for builder jobs that are not issue fixes (Architect pages, translation sync,
// title experiments): fixes row > connector.applyChange > Judge on the preview > approval gate or publish.
// Mirrors the apply, judge and gate steps of graphs/fix.ts, so every change is tested and gated the same way.
import type { Evidence, Tier } from "@autopilot/core";
import { effectiveTier, needsApproval } from "@autopilot/core";
import { judge, type FixDraft, type JudgeReport } from "@autopilot/agents";
import type { JobContext } from "../../runtime/context";
import type { Renderer } from "../../sense/lens";
import { fetchText, measurePage, visualDiff } from "../../ship/measure";
import type { SitePlatform } from "../../ship/platform";
import { pathForFile } from "../fix";

export interface ProposeInput {
  draft: FixDraft;
  issueId: string | null;
  evidence: Evidence;
  /** New pages or new copy: the screenshot will differ from production on purpose. */
  expectVisualChange: boolean;
  /** Extra fields kept on the fix payload (experiment or translation ids). */
  payload?: Record<string, unknown>;
}

export interface ProposeResult {
  fixId: string;
  tier: Tier;
  outcome: "judge_failed" | "awaiting_approval" | "auto_approved";
  report: JudgeReport;
  prUrl: string;
}

export async function proposeCodeChange(
  ctx: JobContext,
  platform: SitePlatform,
  renderer: Renderer,
  p: ProposeInput,
): Promise<ProposeResult> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("a code change needs a site");
  const d = p.draft;
  const { data: override } = await db
    .from("rule_overrides")
    .select("tier")
    .eq("site_id", site.id)
    .eq("rule_id", d.ruleId)
    .maybeSingle();
  const tier = effectiveTier((override?.tier as Tier | null) ?? d.tier, site);
  const files = d.files.map((f) => f.path);
  const { data: fix, error } = await db
    .from("fixes")
    .insert({
      site_id: site.id,
      issue_id: p.issueId,
      agent: d.agent,
      tier,
      mode: "github",
      status: "drafting",
      kind: "code",
      title_plain: d.titlePlain,
      why_plain: d.whyPlain,
      payload: { files, ...p.payload },
      diff_summary: {
        files: d.files.map((f) => ({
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
  if (p.issueId) await db.from("issues").update({ status: "fixing" }).eq("id", p.issueId);
  await e.emit(d.agent, "change_proposed", `Proposed: ${d.titlePlain}`, {
    payload: { fix_id: fixId, files },
  });

  // Courier: branch, commit, pull request, preview.
  await e.handoff(d.agent, "Courier", "Courier is opening the pull request");
  await e.status("Courier", "working", "Opening a pull request and waiting for the preview");
  await e.emit("Courier", "tool_call", "GitHub: create branch, commit, open pull request", {
    payload: { files },
  });
  const preview = await platform.connector.applyChange({
    siteId: site.id,
    issueId: p.issueId ?? "",
    agent: d.agent,
    tier,
    titlePlain: d.titlePlain,
    whyPlain: d.whyPlain,
    evidence: p.evidence,
    kind: "code",
    payload: { ruleId: d.ruleId, ruleName: d.ruleName, files: d.files },
  });
  const pr = await platform.github.getPullRequest(platform.repo, Number(preview.draftRef));
  await db
    .from("fixes")
    .update({
      status: "testing",
      branch: pr.head,
      pr_url: pr.url,
      preview_url: preview.previewUrl ?? null,
      payload: { files, ...p.payload, draftRef: preview.draftRef },
    })
    .eq("id", fixId);
  await e.status("Courier", "idle", `PR #${pr.number} opened with a preview`, {
    lastChange: { label: `PR #${pr.number} opened`, href: pr.url },
  });

  // Judge: every changed page on the preview against production.
  await e.handoff("Courier", "Judge", "Judge is testing the preview");
  await e.status("Judge", "working", "Testing the preview against production", { progress: 0.1 });
  const prod = platform.productionUrl.replace(/\/$/, "");
  const prev = (preview.previewUrl ?? "").replace(/\/$/, "");
  const paths = Array.from(new Set(d.files.map((f) => pathForFile(f.path))));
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
    pairs.push({ path, before: before.page.status < 400 ? before.page : null, after: after.page });
  }
  const robotsChanged = d.files.some((f) => /(^|\/)robots\.txt$/.test(f.path));
  const ratio = p.expectVisualChange
    ? null
    : await visualDiff(prod + paths[0], prev + paths[0]).catch(() => null);
  const { data: kit } = await db
    .from("brand_kits")
    .select("banned_claims")
    .eq("site_id", site.id)
    .maybeSingle();
  const report = await judge({
    siteUrl: prod + "/",
    pairs,
    robots: robotsChanged
      ? {
          before: await fetchText(prod + "/robots.txt", signal),
          after: await fetchText(prev + "/robots.txt", signal),
        }
      : undefined,
    speed: { beforeLcpMs: beforeLcp, afterLcpMs: afterLcp },
    visualDiff: ratio === null ? undefined : { ratio, expectedVisualChange: false },
    bannedClaims: kit?.banned_claims ?? [],
    addedCopy: [d.titlePlain],
  });
  const first = pairs[0]!;
  const words = (pg: typeof first.after | null) => (pg ? (pg.bots?.googlebot ?? pg.raw).wordCount : null);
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
    await platform.github.commentOnPullRequest(platform.repo, Number(preview.draftRef), report.summaryPlain);
    if (p.issueId) await db.from("issues").update({ status: "open" }).eq("id", p.issueId);
    await e.emit("Judge", "error", report.summaryPlain, {
      state: "idle",
      payload: { fix_id: fixId, checks: report.checks.filter((c) => !c.passed) },
    });
    return { fixId, tier, outcome: "judge_failed", report, prUrl: pr.url };
  }
  await e.status("Judge", "idle", `Passed ${report.checks.length} checks on the preview`, {
    payload: { phase: "done", fix_id: fixId },
  });

  // Gate: approval or straight to publish.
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
    if (p.issueId) await db.from("issues").update({ status: "awaiting_approval" }).eq("id", p.issueId);
    await e.emit("Judge", "waiting_approval", `Waiting for your approval: ${d.titlePlain}`, {
      state: "waiting_approval",
      payload: { fix_id: fixId },
    });
    return { fixId, tier, outcome: "awaiting_approval", report, prUrl: pr.url };
  }
  await db.from("fixes").update({ status: "approved" }).eq("id", fixId);
  await db.rpc("request_job", {
    _site: site.id,
    _job_type: "publish",
    _input: { fix_id: fixId },
    _idempotency_key: `publish-${fixId}`,
  });
  await e.handoff(
    "Judge",
    "Courier",
    `${tier === "green" ? "Green change" : "Change"} approved automatically, Courier will publish it`,
  );
  return { fixId, tier, outcome: "auto_approved", report, prUrl: pr.url };
}
