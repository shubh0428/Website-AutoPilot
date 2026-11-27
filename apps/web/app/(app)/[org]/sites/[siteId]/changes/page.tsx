import type { Metadata } from "next";
import Link from "next/link";
import { CircleCheckBig, CircleX, ExternalLink, GitPullRequest, Rocket, Undo2 } from "lucide-react";
import { isAgentName } from "@autopilot/core";
import { AgentGlyph } from "@/components/agent-glyph";
import { cn } from "@/components/ui/cn";
import { requireSite } from "@/lib/auth";
import { toMs } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { FixStatePill, STATE_FILTERS, TierChip, prLabel, type FixRow } from "./fix-state";

export const metadata: Metadata = { title: "Changes" };

type Entry =
  | { kind: "fix"; at: string; fix: FixRow }
  | { kind: "approval"; at: string; fix: FixRow; decision: "approved" | "rejected"; reason: string | null }
  | {
      kind: "deploy";
      at: string;
      fix: FixRow | null;
      provider: string;
      state: string | null;
      url: string | null;
    }
  | { kind: "live"; at: string; fix: FixRow }
  | { kind: "rollback"; at: string; fix: FixRow | null; reason: string; by: string };

export default async function ChangesPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; siteId: string }>;
  searchParams: Promise<{ state?: string }>;
}) {
  const [{ org, siteId }, { state }] = await Promise.all([params, searchParams]);
  const basePath = `/${org}/sites/${siteId}`;
  const sb = await supabaseServer();
  // RLS scopes every query to members, so they run alongside the membership check.
  const [ctx, { data: fixRows }, { data: deploys }, { data: rollbacks }, { data: approvals }] =
    await Promise.all([
      requireSite(org, siteId),
      sb
        .from("fixes")
        .select(
          "id, created_at, issue_id, agent, tier, mode, status, title_plain, attempt, branch, pr_url, preview_url, live_at",
        )
        .eq("site_id", siteId)
        .order("created_at", { ascending: false })
        .limit(200),
      sb
        .from("deploys")
        .select("id, created_at, fix_id, provider, url, state, is_rollback")
        .eq("site_id", siteId)
        .order("created_at", { ascending: false })
        .limit(200),
      sb
        .from("rollbacks")
        .select("id, created_at, fix_id, reason, triggered_by")
        .eq("site_id", siteId)
        .order("created_at", { ascending: false })
        .limit(200),
      sb
        .from("approvals")
        .select("id, fix_id, status, decided_at, reason")
        .eq("site_id", siteId)
        .in("status", ["approved", "rejected"]),
    ]);

  const fixes = (fixRows ?? []) as FixRow[];
  const byId = new Map(fixes.map((f) => [f.id, f]));
  const filter = STATE_FILTERS.find((f) => f.key === state) ?? STATE_FILTERS[0]!;
  const counts = Object.fromEntries(
    STATE_FILTERS.map((f) => [
      f.key,
      f.statuses.length ? fixes.filter((x) => f.statuses.includes(x.status)).length : fixes.length,
    ]),
  );

  const deployedFixes = new Set((deploys ?? []).filter((d) => !d.is_rollback).map((d) => d.fix_id));
  const entries: Entry[] = [
    ...fixes.map((fix) => ({ kind: "fix" as const, at: fix.created_at, fix })),
    ...(approvals ?? []).flatMap((a) => {
      const fix = byId.get(a.fix_id);
      return fix && a.decided_at
        ? [
            {
              kind: "approval" as const,
              at: a.decided_at as string,
              fix,
              decision: a.status,
              reason: a.reason,
            },
          ]
        : [];
    }),
    ...(deploys ?? []).map((d) => ({
      kind: "deploy" as const,
      at: d.created_at as string,
      fix: byId.get(d.fix_id) ?? null,
      provider: d.provider as string,
      state: d.state as string | null,
      url: d.url as string | null,
    })),
    // A fix that went live without a recorded deploy (CMS or edge mode) still shows its go live moment.
    ...fixes
      .filter((f) => f.live_at && !deployedFixes.has(f.id))
      .map((fix) => ({ kind: "live" as const, at: fix.live_at!, fix })),
    ...(rollbacks ?? []).map((r) => ({
      kind: "rollback" as const,
      at: r.created_at as string,
      fix: byId.get(r.fix_id) ?? null,
      reason: r.reason as string,
      by: r.triggered_by as string,
    })),
  ]
    .filter((e) => !filter.statuses.length || (e.fix && filter.statuses.includes(e.fix.status)))
    .sort((a, b) => toMs(b.at) - toMs(a.at));

  const tz = ctx.site.timezone || "UTC";
  const dayFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
  const days: { label: string; items: Entry[] }[] = [];
  for (const e of entries) {
    const label = dayFmt.format(new Date(toMs(e.at)));
    const last = days.at(-1);
    if (last?.label === label) last.items.push(e);
    else days.push({ label, items: [e] });
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[24px] leading-8 font-semibold">Changes</h1>
        <p className="text-[14px] text-muted">
          Every fix, deploy and rollback on {ctx.site.domain}, newest first. Times in {tz}.
        </p>
      </div>

      {fixes.length > 0 ? (
        <dl className="grid grid-cols-3 gap-3 sm:max-w-[560px]">
          {[
            { key: "live", label: "Live", tone: "text-ok" },
            { key: "waiting", label: "Waiting approval", tone: "text-warn" },
            { key: "rolled_back", label: "Rolled back", tone: "text-bad" },
          ].map((s) => (
            <div key={s.key} className="rounded-[10px] border border-line bg-surface px-4 py-3">
              <dt className="text-[13px] text-muted">{s.label}</dt>
              <dd
                className={cn(
                  "tabular mt-1 text-[24px] leading-8 font-semibold",
                  counts[s.key] ? s.tone : "",
                )}
              >
                {counts[s.key]}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <nav aria-label="Filter by state" className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
        <ul className="flex gap-2">
          {STATE_FILTERS.map((f) => {
            const active = f.key === filter.key;
            return (
              <li key={f.key} className="shrink-0">
                <Link
                  href={f.key === "all" ? `${basePath}/changes` : `${basePath}/changes?state=${f.key}`}
                  replace
                  scroll={false}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "touch-target inline-flex h-8 items-center gap-2 rounded-full border px-3 text-[13px] font-medium transition-colors duration-150",
                    active
                      ? "border-line-strong bg-surface-2 text-fg"
                      : "border-line text-muted hover:border-line-strong hover:text-fg",
                  )}
                >
                  {f.label}
                  <span className="tabular font-mono text-[12px] text-muted">{counts[f.key]}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {fixes.length === 0 ? (
        <div className="rounded-[10px] border border-line bg-surface p-6">
          <h2 className="text-[16px] font-semibold">No changes yet</h2>
          <p className="mt-1 max-w-[60ch] text-[14px] leading-6 text-muted">
            When an agent fixes a problem, its pull request, preview, deploy and any rollback show up here.
            Connect GitHub to let Courier open pull requests.
          </p>
          <Link
            href={`${basePath}/connections`}
            className="touch-target mt-4 inline-flex h-9 items-center rounded-[8px] border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-line-strong"
          >
            Open connections
          </Link>
        </div>
      ) : entries.length === 0 ? (
        <p className="rounded-[10px] border border-line bg-surface p-6 text-[14px] text-muted">
          No changes are {filter.label.toLowerCase()} right now.{" "}
          <Link
            href={`${basePath}/changes`}
            replace
            scroll={false}
            className="text-fg underline underline-offset-4"
          >
            Show all changes
          </Link>
        </p>
      ) : (
        <div className="flex flex-col gap-8">
          {days.map((day) => (
            <section key={day.label} aria-labelledby={`day-${day.label}`}>
              <h2 id={`day-${day.label}`} className="mb-3 text-[14px] font-semibold">
                {day.label}
              </h2>
              <ol className="relative flex flex-col border-l border-line pl-6 md:ml-2">
                {day.items.map((e) => (
                  <TimelineRow
                    key={`${e.kind}-${e.fix?.id ?? ""}-${e.at}`}
                    entry={e}
                    time={timeFmt.format(new Date(toMs(e.at)))}
                    basePath={basePath}
                  />
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

const NODE: Record<Entry["kind"], { icon: typeof Rocket; tone: string }> = {
  fix: { icon: GitPullRequest, tone: "text-fg" },
  approval: { icon: CircleCheckBig, tone: "text-ok" },
  deploy: { icon: Rocket, tone: "text-accent" },
  live: { icon: Rocket, tone: "text-accent" },
  rollback: { icon: Undo2, tone: "text-bad" },
};

function TimelineRow({ entry: e, time, basePath }: { entry: Entry; time: string; basePath: string }) {
  const rejected = e.kind === "approval" && e.decision === "rejected";
  const Icon = rejected ? CircleX : NODE[e.kind].icon;
  const fix = e.fix;
  const headline =
    e.kind === "fix"
      ? `${fix?.agent ?? "An agent"} opened a change`
      : e.kind === "approval"
        ? e.decision === "approved"
          ? "Approved"
          : "Rejected"
        : e.kind === "deploy"
          ? `Deployed to production on ${e.provider === "vercel" ? "Vercel" : e.provider}${e.state ? `, ${e.state.toLowerCase()}` : ""}`
          : e.kind === "live"
            ? "Went live"
            : `Rolled back by ${e.by === "sentinel" ? "Sentinel" : "you"}`;

  return (
    <li className="relative pb-5 last:pb-0">
      <span
        aria-hidden
        className={cn(
          "absolute top-0 -left-[37px] grid size-7 place-items-center rounded-full border border-line bg-bg",
          rejected ? "text-bad" : NODE[e.kind].tone,
        )}
      >
        <Icon className="size-3.5" strokeWidth={1.75} />
      </span>
      <div className="rounded-[10px] border border-line bg-surface p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p
            className={cn(
              "text-[13px] font-medium",
              e.kind === "rollback" || rejected ? "text-bad" : "text-muted",
            )}
          >
            {headline}
          </p>
          <time dateTime={e.at} className="tabular ml-auto font-mono text-[12px] text-muted">
            {time}
          </time>
        </div>
        {fix ? (
          <h3 className="mt-1 text-[14px] leading-6 font-semibold">
            <Link href={`${basePath}/changes/${fix.id}`} className="hover:text-accent hover:underline">
              {fix.title_plain || "Untitled change"}
            </Link>
          </h3>
        ) : null}
        {e.kind === "rollback" ? <p className="mt-1 text-[13px] leading-5">{e.reason}</p> : null}
        {e.kind === "approval" && e.reason ? (
          <p className="mt-1 text-[13px] leading-5 text-muted">Reason: {e.reason}</p>
        ) : null}
        {fix ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <FixStatePill status={fix.status} />
            <TierChip tier={fix.tier} />
            <span className="inline-flex h-6 items-center gap-1.5 text-[12px] text-muted">
              {isAgentName(fix.agent) ? <AgentGlyph name={fix.agent} size={14} /> : null}
              {fix.agent}
            </span>
            <span className="ml-auto flex flex-wrap gap-2">
              {fix.pr_url ? <ExternalChip href={fix.pr_url}>{prLabel(fix.pr_url)}</ExternalChip> : null}
              {e.kind === "deploy" && e.url ? (
                <ExternalChip href={e.url}>Live site</ExternalChip>
              ) : fix.preview_url ? (
                <ExternalChip href={fix.preview_url}>Preview</ExternalChip>
              ) : null}
            </span>
          </div>
        ) : null}
      </div>
    </li>
  );
}

function ExternalChip({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="touch-target relative inline-flex h-7 items-center gap-1.5 rounded-[8px] border border-line px-2.5 text-[12px] font-medium text-fg hover:border-line-strong"
    >
      {children}
      <ExternalLink aria-hidden className="size-3 text-muted" strokeWidth={1.75} />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
