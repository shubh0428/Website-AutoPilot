import type { Metadata } from "next";
import Link from "next/link";
import { FileText } from "lucide-react";
import { SCORES, type ScoreMeta } from "@autopilot/core";
import { canApprove, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { cn } from "@/components/ui/cn";
import { ProofTag } from "@/components/scan/proof-tag";
import { SendReport } from "@/components/reports/send-report";

export const metadata: Metadata = { title: "Reports" };

interface ReportRow {
  id: string;
  created_at: string;
  period_start: string;
  period_end: string;
  summary_plain: string | null;
  sent_to: string[];
}

type ScoreRow = { date: string } & Partial<Record<ScoreMeta["key"], number | string | null>>;

/** AI share of voice and citation share come from a sample of AI answers, so they are estimates. */
const ESTIMATED: Partial<Record<ScoreMeta["key"], true>> = { ai_sov: true, citation_share: true };

const day = (d: string, withYear = false) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });

function formatScore(meta: ScoreMeta, v: number): string {
  if (meta.unit === "percent") return `${Math.round(v * 10) / 10}%`;
  if (meta.unit === "ms") return `${(v / 1000).toFixed(1)} s`;
  if (meta.unit === "position") return v.toFixed(1);
  return String(Math.round(v));
}

export default async function ReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; siteId: string }>;
  searchParams: Promise<{ report?: string }>;
}) {
  const { org, siteId } = await params;
  const { report: selectedParam } = await searchParams;
  const ctx = await requireSite(org, siteId);
  const sb = await supabaseServer();
  const { data } = await sb
    .from("reports")
    .select("id, created_at, period_start, period_end, summary_plain, sent_to")
    .eq("site_id", siteId)
    .order("period_end", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(52);
  const reports = (data ?? []) as ReportRow[];
  const selected = reports.find((r) => r.id === selectedParam) ?? reports[0] ?? null;

  const { data: scoreData } = selected
    ? await sb
        .from("scores_daily")
        .select(`date, ${SCORES.map((s) => s.key).join(", ")}`)
        .eq("site_id", siteId)
        .gte("date", selected.period_start)
        .lte("date", selected.period_end)
        .order("date")
    : { data: [] };
  const scores = (scoreData ?? []) as unknown as ScoreRow[];

  const base = `/${org}/sites/${siteId}/reports`;
  const canSend = canApprove(ctx.role);
  const send = (
    <SendReport
      siteId={siteId}
      disabledReason={
        ctx.site.kill_switch
          ? "The kill switch is on, so no jobs can start. Turn it off in Settings first."
          : canSend
            ? undefined
            : "Viewers can read reports. An approver, admin or owner can send one."
      }
    />
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <h1 className="text-[24px] leading-8 font-semibold">Reports</h1>
          <p className="max-w-[60ch] text-[14px] text-muted">
            A plain summary of what the agents found, fixed and measured each week, with the same numbers you
            see on Home.
          </p>
        </div>
        {send}
      </div>

      {reports.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-line-strong p-5 text-[14px]">
          <p className="font-medium">No reports yet.</p>
          <p className="mt-1 max-w-[68ch] text-muted">
            The first weekly report is written after the baseline scan and arrives every Monday once autopilot
            is on. Press Send now to make one from what is measured so far.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
          <nav aria-label="Reports" className="flex flex-col gap-1.5">
            {reports.map((r) => {
              const active = r.id === selected?.id;
              return (
                <Link
                  key={r.id}
                  href={`${base}?report=${r.id}`}
                  replace
                  scroll={false}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-[10px] border p-3 text-[14px]",
                    active
                      ? "border-line-strong bg-surface-2"
                      : "border-line bg-surface hover:border-line-strong",
                  )}
                >
                  <span className="tabular font-medium">
                    {day(r.period_start)} to {day(r.period_end, true)}
                  </span>
                  <span className="line-clamp-2 text-[13px] text-muted">
                    {r.summary_plain ?? "No summary written."}
                  </span>
                </Link>
              );
            })}
          </nav>

          {selected ? <Preview report={selected} scores={scores} /> : null}
        </div>
      )}
    </div>
  );
}

function Preview({ report, scores }: { report: ReportRow; scores: ScoreRow[] }) {
  const spanDays =
    Math.round((Date.parse(report.period_end) - Date.parse(report.period_start)) / 86_400_000) + 1;
  const measured = SCORES.map((meta) => {
    const vals = scores
      .map((s) => (s[meta.key] === null || s[meta.key] === undefined ? null : Number(s[meta.key])))
      .filter((v): v is number => v !== null && Number.isFinite(v));
    return { meta, first: vals[0], last: vals[vals.length - 1], n: vals.length };
  });
  const shown = measured.filter((m) => m.n > 0);
  const missing = measured.filter((m) => m.n === 0);

  return (
    <article
      aria-labelledby="preview-h"
      className="flex flex-col gap-5 rounded-[10px] border border-line bg-surface p-4 md:p-6"
    >
      <header className="flex flex-wrap items-start gap-3">
        <FileText aria-hidden className="mt-1 size-5 shrink-0 text-muted" strokeWidth={1.75} />
        <div className="min-w-0 flex-1">
          <h2 id="preview-h" className="tabular text-[20px] leading-7 font-semibold">
            Week of {day(report.period_start)} to {day(report.period_end, true)}
          </h2>
          <p className="text-[13px] text-muted">
            {report.sent_to.length
              ? `Sent to ${report.sent_to.join(", ")}`
              : "Not sent by email or WhatsApp. Saved on the dashboard."}
          </p>
        </div>
      </header>

      <p className="max-w-[68ch] text-[16px] leading-7">
        {report.summary_plain ?? "No summary was written for this period."}
      </p>

      <section aria-labelledby="numbers-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 id="numbers-h" className="text-[14px] font-semibold">
            The numbers in this period
          </h3>
          <p className="tabular text-[13px] text-muted">
            Measured on {scores.length} of {spanDays} days
          </p>
        </div>
        {shown.length === 0 ? (
          <p className="text-[14px] text-muted">
            No scores were recorded in this period. Scores are saved after each full scan.
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map(({ meta, first, last, n }) => {
              const delta = n > 1 ? last! - first! : null;
              const better = delta !== null && delta !== 0 && delta > 0 === meta.higherIsBetter;
              return (
                <li
                  key={meta.key}
                  className="flex flex-col gap-1 rounded-[8px] border border-line bg-surface-2 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-medium">{meta.label}</p>
                    <ProofTag verified={!ESTIMATED[meta.key]} />
                  </div>
                  <p className="tabular text-[24px] leading-8 font-semibold">{formatScore(meta, last!)}</p>
                  <p className="text-[12px] text-muted">
                    {delta === null ? (
                      "One reading in this period, no change to show yet"
                    ) : delta === 0 ? (
                      "No change in this period"
                    ) : (
                      <span className={better ? "text-ok" : "text-bad"}>
                        {delta > 0 ? "Up" : "Down"} {formatScore(meta, Math.abs(delta))} since{" "}
                        {day(scores[0]!.date)}
                      </span>
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        {missing.length > 0 ? (
          <p className="text-[13px] text-muted">
            Not measured in this period: {missing.map((m) => m.meta.label).join(", ")}.
            {missing.some((m) => m.meta.key === "avg_position")
              ? " Search Rankings needs Search Console."
              : ""}
          </p>
        ) : null}
      </section>
    </article>
  );
}
