import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Check,
  CircleSlash,
  Clock,
  ExternalLink,
  GitBranch,
  KeyRound,
  Undo2,
  X,
} from "lucide-react";
import { isAgentName } from "@autopilot/core";
import { AgentGlyph } from "@/components/agent-glyph";
import { BeforeAfter } from "@/components/before-after";
import { DiffViewer } from "@/components/diff-viewer";
import { ProofTag } from "@/components/scan/proof-tag";
import { cn } from "@/components/ui/cn";
import { canApprove, requireSite } from "@/lib/auth";
import { toMs } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { signScreenshots } from "../../actions";
import { FixStatePill, TierChip, prLabel, type FixMetrics, type FixRow } from "../fix-state";
import { Decision } from "./decision";
import { RollBack } from "./roll-back";
import { missionSteps, type MissionStep, type StepState } from "./steps";

export const metadata: Metadata = { title: "Mission view" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function MissionPage({
  params,
}: {
  params: Promise<{ org: string; siteId: string; fixId: string }>;
}) {
  const { org, siteId, fixId } = await params;
  if (!UUID.test(fixId)) notFound();
  const basePath = `/${org}/sites/${siteId}`;
  const sb = await supabaseServer();

  const [ctx, { data: fixData }] = await Promise.all([
    requireSite(org, siteId),
    sb.from("fixes").select("*").eq("id", fixId).eq("site_id", siteId).maybeSingle(),
  ]);
  if (!fixData) notFound();
  const fix = fixData as FixRow;

  const [
    { data: issue },
    { data: approval },
    { data: deploy },
    { data: rollback },
    { data: told },
    { data: gsc },
  ] = await Promise.all([
    fix.issue_id
      ? sb.from("issues").select("title_plain, rule_id, first_seen_at").eq("id", fix.issue_id).maybeSingle()
      : Promise.resolve({ data: null }),
    sb
      .from("approvals")
      .select("id, status, created_at, decided_at, reason")
      .eq("fix_id", fixId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    sb
      .from("deploys")
      .select("created_at, state, provider, url")
      .eq("fix_id", fixId)
      .eq("is_rollback", false)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    sb
      .from("rollbacks")
      .select("created_at, reason, triggered_by, metrics")
      .eq("fix_id", fixId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    sb
      .from("agent_events")
      .select("created_at")
      .eq("site_id", siteId)
      .eq("payload->>fix_id", fixId)
      .in("agent", ["Radar", "Cartographer"])
      .in("kind", ["tool_call", "published"])
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    sb.from("connections").select("status").eq("site_id", siteId).eq("type", "gsc").maybeSingle(),
  ]);

  const { data: rule } = issue?.rule_id
    ? await sb.from("rules").select("name").eq("id", issue.rule_id).maybeSingle()
    : { data: null };

  const before = fix.before_metrics ?? {};
  const after = fix.after_metrics ?? {};
  const shotPaths = [before.screenshot, after.screenshot].filter((p): p is string => typeof p === "string");
  const shots = shotPaths.length ? await signScreenshots(siteId, shotPaths) : {};
  const beforeShot = before.screenshot ? shots[before.screenshot] : undefined;
  const afterShot = after.screenshot ? shots[after.screenshot] : undefined;

  const steps = missionSteps({
    fix,
    issue,
    ruleName: rule?.name ?? null,
    approval,
    deploy,
    rollback,
    toldGoogleAt: told?.created_at ?? null,
    gscConnected: gsc?.status === "connected",
    basePath,
    now: Date.now(),
  });

  const tz = ctx.site.timezone || "UTC";
  const when = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const fmt = (ts: string | null | undefined) => (ts ? when.format(new Date(toMs(ts))) : null);
  const pendingApproval = approval?.status === "pending" ? approval : null;
  const checks = fix.judge_report?.checks ?? [];
  const files = fix.diff_summary?.files ?? [];
  const doneCount = steps.filter((s) => s.state === "done" || s.state === "skipped").length;

  return (
    <div className="flex flex-col gap-6">
      <Link
        href={`${basePath}/changes`}
        className="touch-target inline-flex h-8 w-fit items-center gap-1.5 rounded-[8px] text-[13px] text-muted hover:text-fg"
      >
        <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
        All changes
      </Link>

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <FixStatePill status={fix.status} />
          <TierChip tier={fix.tier} />
          <span className="inline-flex h-6 items-center gap-1.5 text-[13px] text-muted">
            {isAgentName(fix.agent) ? <AgentGlyph name={fix.agent} size={16} /> : null}
            {fix.agent}
          </span>
          <span className="tabular font-mono text-[12px] text-muted">{fmt(fix.created_at)}</span>
        </div>
        <h1 className="max-w-[48ch] text-[24px] leading-8 font-semibold">
          {fix.title_plain || "Untitled change"}
        </h1>
        {fix.why_plain ? (
          <p className="max-w-[72ch] text-[14px] leading-6 text-muted">{fix.why_plain}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          {fix.pr_url ? <ExternalChip href={fix.pr_url}>{prLabel(fix.pr_url)}</ExternalChip> : null}
          {fix.preview_url ? <ExternalChip href={fix.preview_url}>Preview</ExternalChip> : null}
          {fix.branch ? (
            <span className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-[8px] bg-surface-2 px-2.5 font-mono text-[12px] text-muted">
              <GitBranch aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{fix.branch}</span>
            </span>
          ) : null}
        </div>
        {pendingApproval ? (
          <div className="mt-1 flex flex-col gap-3 rounded-[10px] border border-warn/40 bg-surface p-4 sm:flex-row sm:items-center">
            <p className="flex-1 text-[14px] leading-6">
              <span className="font-semibold text-warn">Waiting for approval.</span>{" "}
              {fix.judge_report?.passed
                ? "The Judge passed it on the preview."
                : "Check the preview and the results before you decide."}
            </p>
            {canApprove(ctx.role) ? (
              <Decision siteId={siteId} approvalId={pendingApproval.id} title={fix.title_plain} />
            ) : (
              <p className="text-[13px] text-muted">An owner, admin or approver decides on this change.</p>
            )}
          </div>
        ) : null}
        {fix.status === "live" && canApprove(ctx.role) ? (
          <div className="mt-1 flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4 sm:flex-row sm:items-center">
            <p className="flex-1 text-[14px] leading-6">
              <span className="font-semibold">This change is live.</span> Sentinel keeps watching it and rolls
              it back on its own if the page gets worse. You can also roll it back now.
            </p>
            <RollBack siteId={siteId} fixId={fix.id} title={fix.title_plain} />
          </div>
        ) : null}
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section
          aria-labelledby="mission-h"
          className="rounded-[10px] border border-line bg-surface p-4 md:p-5"
        >
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <h2 id="mission-h" className="text-[16px] font-semibold">
              Bug to live
            </h2>
            <p className="tabular font-mono text-[12px] text-muted">
              {doneCount} of {steps.length} steps
            </p>
          </div>
          <ol className="flex flex-col">
            {steps.map((s, i) => (
              <StepRow key={s.n} step={s} last={i === steps.length - 1} time={fmt(s.at)} />
            ))}
          </ol>
        </section>

        <div className="flex min-w-0 flex-col gap-6">
          <section
            aria-labelledby="compare-h"
            className="rounded-[10px] border border-line bg-surface p-4 md:p-5"
          >
            <h2 id="compare-h" className="mb-3 text-[16px] font-semibold">
              Before and after
            </h2>
            {afterShot ? (
              <BeforeAfter
                label="Compare the page before and after this change"
                aspect="16 / 10"
                before={
                  beforeShot
                    ? { kind: "image", src: beforeShot, alt: "The page before this change" }
                    : { kind: "text", content: <NoShot text="No screenshot from before the change." /> }
                }
                after={{ kind: "image", src: afterShot, alt: "The page after this change" }}
              />
            ) : (
              <div className="grid min-h-40 place-items-center rounded-[8px] border border-dashed border-line-strong bg-surface-2 p-6 text-center">
                <p className="max-w-[40ch] text-[14px] leading-6 text-muted">
                  Screenshots appear here once the Judge runs on the preview and compares it with the live
                  site.
                </p>
              </div>
            )}
          </section>

          <section
            aria-labelledby="results-h"
            className="rounded-[10px] border border-line bg-surface p-4 md:p-5"
          >
            <h2 id="results-h" className="text-[16px] font-semibold">
              Results
            </h2>
            <p className="mb-3 text-[13px] text-muted">
              Before is the live site when the change was made. After is measured once the change is live.
            </p>
            <ul className="grid gap-3 sm:grid-cols-2">
              {METRICS.map((m) => (
                <MetricTile key={m.key} metric={m} before={before[m.key]} after={after[m.key]} />
              ))}
            </ul>
          </section>

          <section
            aria-labelledby="judge-h"
            className="rounded-[10px] border border-line bg-surface p-4 md:p-5"
          >
            <h2 id="judge-h" className="text-[16px] font-semibold">
              Judge checks
            </h2>
            {fix.judge_report?.summaryPlain ? (
              <p className="mt-1 text-[13px] text-muted">{fix.judge_report.summaryPlain}</p>
            ) : null}
            {checks.length === 0 ? (
              <p className="mt-3 text-[14px] text-muted">
                No checks yet. The Judge tests speed, schema, the bot view and a visual comparison on the
                preview.
              </p>
            ) : (
              <ul className="mt-3 flex flex-col">
                {checks.map((c) => (
                  <li key={c.name} className="flex gap-3 border-b border-line py-2.5 last:border-0">
                    <span
                      className={cn(
                        "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full",
                        c.passed ? "bg-ok/15 text-ok" : "bg-bad/15 text-bad",
                      )}
                    >
                      {c.passed ? (
                        <Check aria-hidden className="size-3" strokeWidth={2.5} />
                      ) : (
                        <X aria-hidden className="size-3" strokeWidth={2.5} />
                      )}
                      <span className="sr-only">{c.passed ? "Passed" : "Failed"}</span>
                    </span>
                    <div className="min-w-0 flex-1 text-[13px] leading-5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <p className="font-medium">{c.name}</p>
                        {c.before !== undefined || c.after !== undefined ? (
                          <p className="tabular font-mono text-[12px] text-muted">
                            {String(c.before ?? "none")} to {String(c.after ?? "none")}
                          </p>
                        ) : null}
                      </div>
                      {c.detailPlain ? <p className="text-muted">{c.detailPlain}</p> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section
            aria-labelledby="files-h"
            className="rounded-[10px] border border-line bg-surface p-4 md:p-5"
          >
            <h2 id="files-h" className="mb-3 text-[16px] font-semibold">
              What changed
            </h2>
            <DiffViewer files={files} />
          </section>
        </div>
      </div>
    </div>
  );
}

type MetricKey = Exclude<keyof FixMetrics, "screenshot">;

const METRICS: { key: MetricKey; label: string; better: "up" | "down"; verified: boolean; unit?: "ms" }[] = [
  { key: "botWords", label: "Words bots can read", better: "up", verified: true },
  { key: "lighthousePerf", label: "Lighthouse performance", better: "up", verified: false },
  { key: "schemaErrors", label: "Schema errors", better: "down", verified: true },
  { key: "lcpMs", label: "Largest content paint", better: "down", verified: false, unit: "ms" },
];

function MetricTile({
  metric,
  before,
  after,
}: {
  metric: (typeof METRICS)[number];
  before: number | undefined;
  after: number | undefined;
}) {
  const show = (v: number) =>
    metric.unit === "ms" ? `${(v / 1000).toFixed(1)} s` : v.toLocaleString("en-US");
  const has = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const delta = has(before) && has(after) ? after - before : null;
  const good = delta === null || delta === 0 ? null : metric.better === "up" ? delta > 0 : delta < 0;
  return (
    <li className="flex flex-col gap-2 rounded-[8px] border border-line p-3">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] leading-5 font-medium">{metric.label}</p>
        <ProofTag verified={metric.verified} />
      </div>
      <div className="flex items-baseline gap-2">
        <span className="tabular text-[13px] text-muted">{has(before) ? show(before) : "Not measured"}</span>
        <span aria-hidden className="text-muted">
          to
        </span>
        <span className="tabular text-[20px] leading-7 font-semibold">
          {has(after) ? show(after) : "Not yet"}
        </span>
      </div>
      <p
        className={cn(
          "tabular font-mono text-[12px]",
          good === null ? "text-muted" : good ? "text-ok" : "text-bad",
        )}
      >
        {delta === null
          ? has(after)
            ? "No starting value to compare"
            : "Measured once the change is live"
          : delta === 0
            ? "No change"
            : `${delta > 0 ? "+" : "-"}${show(Math.abs(delta))} ${good ? "better" : "worse"}`}
      </p>
    </li>
  );
}

const NODE: Record<StepState, { ring: string; label: string; tone: string }> = {
  done: { ring: "border-ok/50 bg-ok/10 text-ok", label: "Done", tone: "text-ok" },
  current: { ring: "border-accent bg-accent/10 text-accent", label: "In progress", tone: "text-accent" },
  waiting: { ring: "border-warn bg-warn/10 text-warn", label: "Waiting for you", tone: "text-warn" },
  failed: { ring: "border-bad bg-bad/10 text-bad", label: "Failed", tone: "text-bad" },
  blocked: { ring: "border-line-strong bg-surface-2 text-muted", label: "Blocked", tone: "text-muted" },
  rolled_back: { ring: "border-bad bg-bad/10 text-bad", label: "Rolled back", tone: "text-bad" },
  upcoming: { ring: "border-line bg-surface text-muted", label: "Next", tone: "text-muted" },
  skipped: { ring: "border-line bg-surface text-muted", label: "Skipped", tone: "text-muted" },
};

function StepRow({ step, last, time }: { step: MissionStep; last: boolean; time: string | null }) {
  const node = NODE[step.state];
  const quiet = step.state === "upcoming" || step.state === "skipped";
  return (
    <li
      className="relative flex gap-4 pb-5 last:pb-0"
      aria-current={step.state === "current" || step.state === "waiting" ? "step" : undefined}
    >
      {!last ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-8 bottom-0 left-[13.5px] w-px",
            step.state === "done" ? "bg-ok/40" : "bg-line",
          )}
        />
      ) : null}
      <span
        aria-hidden
        className={cn("relative grid size-7 shrink-0 place-items-center rounded-full border", node.ring)}
      >
        {step.state === "current" ? (
          <>
            <span className="live-ping absolute inset-1 rounded-full bg-accent/40" />
            <span className="relative size-2 rounded-full bg-accent" />
          </>
        ) : (
          <StepIcon state={step.state} n={step.n} />
        )}
      </span>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className={cn("text-[14px] leading-6 font-semibold", quiet && "text-muted")}>{step.name}</h3>
          <span className={cn("text-[12px] font-medium", node.tone)}>{node.label}</span>
          {time ? <time className="tabular ml-auto font-mono text-[12px] text-muted">{time}</time> : null}
        </div>
        <p className="text-[13px] leading-5 text-muted">{step.detail}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            {isAgentName(step.agent) ? <AgentGlyph name={step.agent} size={14} /> : null}
            {step.agent}
          </span>
          {step.link ? (
            step.link.external ? (
              <a
                href={step.link.href}
                target="_blank"
                rel="noreferrer"
                className="touch-target relative inline-flex h-6 items-center gap-1 font-medium text-fg hover:text-accent"
              >
                {step.link.label}
                <ExternalLink aria-hidden className="size-3" strokeWidth={1.75} />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ) : (
              <Link
                href={step.link.href}
                className="touch-target inline-flex h-6 items-center font-medium text-fg hover:text-accent"
              >
                {step.link.label}
              </Link>
            )
          ) : null}
        </p>
      </div>
    </li>
  );
}

function StepIcon({ state, n }: { state: StepState; n: number }) {
  const cls = "size-3.5";
  switch (state) {
    case "done":
      return <Check className={cls} strokeWidth={2.5} />;
    case "waiting":
      return <Clock className={cls} strokeWidth={2} />;
    case "failed":
      return <X className={cls} strokeWidth={2.5} />;
    case "blocked":
      return <KeyRound className={cls} strokeWidth={2} />;
    case "rolled_back":
      return <Undo2 className={cls} strokeWidth={2} />;
    case "skipped":
      return <CircleSlash className={cls} strokeWidth={1.75} />;
    default:
      return <span className="tabular font-mono text-[12px]">{n}</span>;
  }
}

function NoShot({ text }: { text: string }) {
  return (
    <p className="grid h-full min-h-40 place-items-center p-6 text-center text-[13px] text-muted">{text}</p>
  );
}

function ExternalChip({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="touch-target relative inline-flex h-7 items-center gap-1.5 rounded-[8px] border border-line px-2.5 text-[13px] font-medium hover:border-line-strong"
    >
      {children}
      <ExternalLink aria-hidden className="size-3.5 text-muted" strokeWidth={1.75} />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
