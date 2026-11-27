import type { Tier } from "@autopilot/core";
import { cn } from "@/components/ui/cn";

export type FixStatus =
  | "drafting"
  | "testing"
  | "failed"
  | "awaiting_approval"
  | "approved"
  | "publishing"
  | "live"
  | "rolled_back";

export interface FixRow {
  id: string;
  created_at: string;
  issue_id: string | null;
  agent: string;
  tier: Tier;
  mode: string;
  status: FixStatus;
  title_plain: string;
  why_plain: string;
  attempt: number;
  branch: string | null;
  pr_url: string | null;
  preview_url: string | null;
  diff_summary: { files?: { path: string; additions: number; deletions: number; patch?: string }[] };
  judge_report: {
    passed?: boolean;
    summaryPlain?: string;
    rejected?: boolean;
    reason?: string | null;
    checks?: { name: string; before?: unknown; after?: unknown; passed: boolean; detailPlain?: string }[];
  };
  before_metrics: FixMetrics;
  after_metrics: FixMetrics;
  live_at: string | null;
}

export interface FixMetrics {
  botWords?: number;
  lighthousePerf?: number;
  schemaErrors?: number;
  lcpMs?: number;
  screenshot?: string;
}

const STATUS: Record<FixStatus, { label: string; tone: string; dot: string }> = {
  drafting: { label: "Drafting", tone: "border-line text-muted", dot: "bg-muted" },
  testing: { label: "Testing", tone: "border-accent/40 text-fg", dot: "bg-accent" },
  failed: { label: "Failed", tone: "border-bad/60 text-bad", dot: "bg-bad" },
  awaiting_approval: { label: "Waiting approval", tone: "border-warn/60 text-warn", dot: "bg-warn" },
  approved: { label: "Approved", tone: "border-accent/40 text-fg", dot: "bg-accent" },
  publishing: { label: "Publishing", tone: "border-accent/40 text-fg", dot: "bg-accent" },
  live: { label: "Live", tone: "border-ok/60 text-ok", dot: "bg-ok" },
  rolled_back: { label: "Rolled back", tone: "border-bad/60 text-bad", dot: "bg-bad" },
};

export function fixStatusLabel(status: string): string {
  return STATUS[status as FixStatus]?.label ?? status;
}

export function FixStatePill({ status, className }: { status: string; className?: string }) {
  const s = STATUS[status as FixStatus] ?? STATUS.drafting;
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium",
        s.tone,
        className,
      )}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", s.dot)} />
      {s.label}
    </span>
  );
}

const TIER_TONE: Record<Tier, string> = { green: "text-ok", amber: "text-warn", red: "text-bad" };
const TIER_LABEL: Record<Tier, string> = { green: "Green", amber: "Amber", red: "Red" };

export function TierChip({ tier }: { tier: Tier }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full bg-surface-2 px-2 text-[12px] font-medium">
      <span aria-hidden className={cn("size-1.5 rounded-full bg-current", TIER_TONE[tier])} />
      {TIER_LABEL[tier]} tier
    </span>
  );
}

/** "PR #44" from a GitHub pull request address. */
export function prLabel(url: string): string {
  const n = url.match(/\/pull\/(\d+)/)?.[1];
  return n ? `PR #${n}` : "Pull request";
}

/** Filters on the Changes timeline; `statuses` empty means everything. */
export const STATE_FILTERS: { key: string; label: string; statuses: FixStatus[] }[] = [
  { key: "all", label: "All", statuses: [] },
  { key: "waiting", label: "Waiting approval", statuses: ["awaiting_approval"] },
  { key: "in_progress", label: "In progress", statuses: ["drafting", "testing", "approved", "publishing"] },
  { key: "live", label: "Live", statuses: ["live"] },
  { key: "rolled_back", label: "Rolled back", statuses: ["rolled_back"] },
  { key: "failed", label: "Failed", statuses: ["failed"] },
];
