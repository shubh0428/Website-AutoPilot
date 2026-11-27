// The 12 steps of the bug to live flow (spec section 10), each derived from what the database records.
import { toMs } from "@/lib/format";
import { prLabel, type FixRow } from "../fix-state";

export type StepState =
  "done" | "current" | "waiting" | "failed" | "blocked" | "rolled_back" | "upcoming" | "skipped";

export interface MissionStep {
  n: number;
  name: string;
  agent: string;
  state: StepState;
  detail: string;
  at?: string | null;
  link?: { href: string; label: string; external?: boolean };
}

export interface MissionInput {
  fix: FixRow;
  issue: { title_plain: string; rule_id: string; first_seen_at: string } | null;
  ruleName: string | null;
  approval: { status: string; created_at: string; decided_at: string | null; reason: string | null } | null;
  deploy: { created_at: string; state: string | null; provider: string; url: string | null } | null;
  rollback: { created_at: string; reason: string; triggered_by: string } | null;
  toldGoogleAt: string | null;
  gscConnected: boolean;
  basePath: string;
  now: number;
}

const DAY = 86_400_000;
const PAST_TESTING = new Set(["awaiting_approval", "approved", "publishing", "live", "rolled_back"]);

export function missionSteps(m: MissionInput): MissionStep[] {
  const { fix, approval, deploy, rollback } = m;
  const rejected = fix.judge_report?.rejected === true || approval?.status === "rejected";
  const judgeFailed = fix.status === "failed" && !rejected;
  const testedOk = PAST_TESTING.has(fix.status) || fix.judge_report?.passed === true;
  const liveAt = fix.live_at ?? deploy?.created_at ?? null;
  const shipped = fix.status === "live" || fix.status === "rolled_back" || !!fix.live_at;
  const code = fix.mode === "github";
  const escalated = judgeFailed && fix.attempt >= 3;

  const steps: MissionStep[] = [];
  const add = (s: Omit<MissionStep, "n">) => steps.push({ ...s, n: steps.length + 1 });

  add({
    name: "Find the bug",
    agent: "Doctor",
    state: "done",
    detail: m.issue
      ? `${m.issue.rule_id}${m.ruleName ? ` ${m.ruleName}` : ""}: ${m.issue.title_plain}`
      : "Logged with evidence from the scan.",
    at: m.issue?.first_seen_at ?? null,
    link: fix.issue_id ? { href: `${m.basePath}/issues`, label: "Open the issue board" } : undefined,
  });

  add({
    name: "Fix on a branch",
    agent: fix.agent,
    state:
      fix.branch || testedOk || judgeFailed ? "done" : fix.status === "drafting" ? "current" : "upcoming",
    detail: fix.branch
      ? `${fix.agent} wrote the change on ${fix.branch}${fix.attempt > 1 ? `, attempt ${fix.attempt} of 3` : ""}.`
      : code
        ? `${fix.agent} is writing the change in an isolated copy of the code.`
        : `${fix.agent} drafts the change in ${fix.mode === "cms" ? "the CMS" : `${fix.mode} mode`}.`,
    at: fix.created_at,
  });

  add({
    name: "Open a PR",
    agent: "Courier",
    state: !code
      ? "skipped"
      : fix.pr_url
        ? "done"
        : fix.status === "drafting" && fix.branch
          ? "current"
          : "upcoming",
    detail: !code
      ? "Not a code change: it goes in as a draft instead of a pull request."
      : fix.pr_url
        ? "Pull request opened with the evidence, the files changed and an undo link."
        : "Courier opens a pull request once the change is written.",
    link: fix.pr_url ? { href: fix.pr_url, label: prLabel(fix.pr_url), external: true } : undefined,
  });

  add({
    name: "CI checks",
    agent: "Judge",
    state: !code
      ? "skipped"
      : testedOk || (judgeFailed && fix.preview_url)
        ? "done"
        : judgeFailed
          ? "failed"
          : fix.status === "testing"
            ? "current"
            : "upcoming",
    detail: !code
      ? "No build to run for this kind of change."
      : testedOk || (judgeFailed && fix.preview_url)
        ? "Build, tests and the SEO guard passed."
        : judgeFailed
          ? "The build or tests failed on this branch."
          : "Build, tests and the SEO guard run on the pull request.",
  });

  add({
    name: "Preview deploy",
    agent: "Courier",
    state: fix.preview_url ? "done" : fix.status === "testing" ? "current" : "upcoming",
    detail: fix.preview_url
      ? "A private copy of the site with this change is running."
      : "A private copy of the site gets built with this change.",
    link: fix.preview_url ? { href: fix.preview_url, label: "Open the preview", external: true } : undefined,
  });

  const checks = fix.judge_report?.checks ?? [];
  add({
    name: "Judge tests it",
    agent: "Judge",
    state:
      fix.judge_report?.passed === true || (testedOk && !judgeFailed)
        ? "done"
        : judgeFailed
          ? "failed"
          : fix.status === "testing" && fix.preview_url
            ? "current"
            : "upcoming",
    detail: judgeFailed
      ? `${fix.judge_report?.summaryPlain ?? "The Judge found a problem on the preview."} ${
          escalated
            ? "After 3 attempts it went to a person with the full log."
            : "The agent tries again on the same branch."
        }`
      : (fix.judge_report?.summaryPlain ??
        (checks.length
          ? `${checks.filter((c) => c.passed).length} of ${checks.length} checks passed.`
          : "Speed, schema, bot view and a visual comparison against the live site.")),
  });

  add({
    name: "Approval",
    agent: "Judge",
    state: rejected
      ? "failed"
      : approval?.status === "pending"
        ? "waiting"
        : approval?.status === "approved" || (testedOk && fix.status !== "awaiting_approval")
          ? "done"
          : approval?.status === "expired"
            ? "failed"
            : "upcoming",
    detail: rejected
      ? `Rejected${approval?.reason || fix.judge_report?.reason ? `: ${approval?.reason ?? fix.judge_report?.reason}` : "."}`
      : approval?.status === "pending"
        ? fix.tier === "red"
          ? "Red tier: a person always decides. Waiting for your yes or no."
          : "Waiting for your one click approval."
        : approval?.status === "approved"
          ? "Approved."
          : approval?.status === "expired"
            ? "The approval request expired without a decision."
            : testedOk && fix.tier === "green"
              ? "Green tier: approved automatically."
              : fix.tier === "green"
                ? "Green tier changes go through on their own."
                : "A person approves amber and red changes.",
    at: approval?.decided_at ?? (approval?.status === "pending" ? approval.created_at : null),
  });

  add({
    name: "Merge to main",
    agent: "Courier",
    state:
      shipped || deploy
        ? "done"
        : fix.status === "approved" || fix.status === "publishing"
          ? "current"
          : "upcoming",
    detail:
      shipped || deploy
        ? code
          ? "Merged under the branch protection rules."
          : "Published from the draft."
        : "Merged only by the rules you set. Agents never bypass branch protection.",
  });

  add({
    name: "Goes live",
    agent: "Courier",
    state: shipped ? "done" : fix.status === "publishing" ? "current" : "upcoming",
    detail: shipped
      ? `Live on production${deploy?.state ? `, deploy ${deploy.state.toLowerCase()}` : ""}.`
      : "Production deploys and Courier waits until it is ready.",
    at: shipped ? liveAt : null,
  });

  add({
    name: "Tell Google",
    agent: "Radar",
    state: !shipped ? "upcoming" : m.toldGoogleAt ? "done" : m.gscConnected ? "current" : "blocked",
    detail: m.toldGoogleAt
      ? "Sitemap resubmitted, IndexNow pinged and the changed pages sent for inspection."
      : shipped && !m.gscConnected
        ? "Connect Search Console so Radar can ask Google to recrawl the changed pages."
        : "Sitemap resubmit, IndexNow ping and URL inspection of the changed pages.",
    at: m.toldGoogleAt,
    link:
      shipped && !m.toldGoogleAt && !m.gscConnected
        ? { href: `${m.basePath}/connections`, label: "Connect Search Console" }
        : undefined,
  });

  const day = liveAt ? Math.floor((m.now - toMs(liveAt)) / DAY) : 0;
  add({
    name: "Watch 7 days",
    agent: "Sentinel",
    state: !shipped ? "upcoming" : rollback ? "failed" : day >= 7 ? "done" : "current",
    detail: rollback
      ? `Sentinel saw a drop: ${rollback.reason}.`
      : !shipped
        ? "Rankings, speed, errors and AI answers are compared with the baseline from before the change."
        : day >= 7
          ? "Seven days with no drop against the baseline."
          : `Day ${day + 1} of 7. Rankings, speed, errors and AI answers are compared with the baseline.`,
  });

  add({
    name: "Roll back",
    agent: "Sentinel",
    state: rollback ? "rolled_back" : shipped && day >= 7 ? "skipped" : "upcoming",
    detail: rollback
      ? `Rolled back by ${rollback.triggered_by === "sentinel" ? "Sentinel" : "you"}. The previous deploy is live again and a revert keeps main in step.`
      : shipped && day >= 7
        ? "Not needed."
        : "Only if something gets worse: instant rollback plus a revert pull request.",
    at: rollback?.created_at ?? null,
  });

  return steps;
}
