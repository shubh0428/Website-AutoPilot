import type { Metadata } from "next";
import {
  inTrustMonth,
  TRUST_MONTH_DAYS,
  type AgentName,
  type ApprovalMode,
  type Tier,
} from "@autopilot/core";
import { ApprovalQueue } from "@/components/approvals/approval-queue";
import { DecidedHistory } from "@/components/approvals/decided-history";
import type { DecidedApproval, FixMetrics, JudgeCheck, PendingApproval } from "@/components/approvals/types";
import type { DiffFile } from "@/components/diff-viewer";
import { canApprove, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { decideApprovals } from "./actions";

export const metadata: Metadata = { title: "Approvals" };

const FIX_COLUMNS =
  "id, tier, agent, title_plain, why_plain, pr_url, preview_url, diff_summary, judge_report, before_metrics, after_metrics";

interface FixJoin {
  id: string;
  tier: Tier;
  agent: AgentName;
  title_plain: string;
  why_plain: string;
  pr_url: string | null;
  preview_url: string | null;
  diff_summary: { files?: DiffFile[] } | null;
  judge_report: { passed?: boolean; summaryPlain?: string; checks?: JudgeCheck[] } | null;
  before_metrics: FixMetrics | null;
  after_metrics: FixMetrics | null;
}

const MODE_NAME: Record<ApprovalMode, string> = {
  strict: "Strict",
  standard: "Standard",
  trusted: "Trusted",
};

function emptyText(mode: ApprovalMode, trustMonth: boolean): string {
  if (mode === "strict" && trustMonth)
    return "Nothing waits for you. Green fixes ship on their own once the trust month ends.";
  if (mode === "strict")
    return "Nothing waits for you. In strict mode every change stops here first, so the next one shows up as soon as Judge passes it.";
  if (mode === "standard")
    return "Nothing waits for you. Green fixes ship on their own; Amber and Red changes stop here first.";
  return "Nothing waits for you. Green and Amber fixes ship on their own; only Red changes stop here.";
}

export default async function ApprovalsPage({
  params,
}: {
  params: Promise<{ org: string; siteId: string }>;
}) {
  const { org, siteId } = await params;
  const sb = await supabaseServer();
  const basePath = `/${org}/sites/${siteId}`;

  // RLS scopes both lists to members, so they load alongside the membership check.
  const [ctx, { data: pending }, { data: decided }] = await Promise.all([
    requireSite(org, siteId),
    sb
      .from("approvals")
      .select(`id, created_at, fix:fixes!inner(${FIX_COLUMNS})`)
      .eq("site_id", siteId)
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .limit(100),
    sb
      .from("approvals")
      .select("id, status, decided_at, reason, channel, fix:fixes!inner(id, tier, agent, title_plain)")
      .eq("site_id", siteId)
      .neq("status", "pending")
      .order("decided_at", { ascending: false, nullsFirst: false })
      .limit(20),
  ]);

  const items: PendingApproval[] = (pending ?? []).map((a) => {
    const f = a.fix as unknown as FixJoin;
    return {
      id: a.id,
      createdAt: a.created_at,
      fixId: f.id,
      tier: f.tier,
      agent: f.agent,
      title: f.title_plain,
      why: f.why_plain,
      prUrl: f.pr_url,
      previewUrl: f.preview_url,
      files: (f.diff_summary?.files ?? []).filter((x) => x && typeof x.path === "string"),
      judge: {
        passed: typeof f.judge_report?.passed === "boolean" ? f.judge_report.passed : null,
        summary: f.judge_report?.summaryPlain ?? null,
        checks: Array.isArray(f.judge_report?.checks) ? f.judge_report.checks : [],
      },
      before: f.before_metrics ?? {},
      after: f.after_metrics ?? {},
    };
  });

  const history: DecidedApproval[] = (decided ?? []).map((a) => {
    const f = a.fix as unknown as Pick<FixJoin, "id" | "tier" | "agent" | "title_plain">;
    return {
      id: a.id,
      fixId: f.id,
      status: a.status,
      decidedAt: a.decided_at,
      reason: a.reason,
      channel: a.channel,
      tier: f.tier,
      agent: f.agent,
      title: f.title_plain,
    };
  });

  const mode = ctx.site.approval_mode as ApprovalMode;
  const trustStarted = (ctx.site as typeof ctx.site & { trust_month_started?: string | null })
    .trust_month_started;
  const trustMonth = inTrustMonth({ approvalMode: mode, trustMonthStarted: trustStarted ?? null });
  const trustDay = trustStarted
    ? Math.min(TRUST_MONTH_DAYS, Math.floor((Date.now() - new Date(trustStarted).getTime()) / 86_400_000) + 1)
    : null;

  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-[24px] leading-8 font-semibold">Approvals</h1>
        <p className="max-w-[72ch] text-[14px] text-muted">
          Changes that wait for your yes or no. Judge has tested each one on a private preview of{" "}
          {ctx.site.domain}; nothing goes live until you approve it.
        </p>
        <p className="mt-2 text-[13px] text-muted">
          Approval mode: <span className="font-medium text-fg">{MODE_NAME[mode] ?? mode}</span>
          {trustMonth && trustDay ? (
            <>
              . Trust month, day <span className="tabular">{trustDay}</span> of {TRUST_MONTH_DAYS}
              {mode === "strict" ? ": Green changes wait for you too." : "."}
            </>
          ) : (
            "."
          )}
        </p>
      </div>
      <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_360px]">
        <ApprovalQueue
          items={items}
          basePath={basePath}
          canDecide={canApprove(ctx.role)}
          bulkGreen={trustMonth}
          emptyText={emptyText(mode, trustMonth)}
          decide={decideApprovals}
        />
        <DecidedHistory items={history} basePath={basePath} timeZone={ctx.site.timezone || "UTC"} />
      </div>
    </div>
  );
}
