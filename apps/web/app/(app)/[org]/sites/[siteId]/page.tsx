import type { Metadata } from "next";
import Link from "next/link";
import { SCORES, type ScoreKey, type ScoreMeta } from "@autopilot/core";
import { requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { loadIssues } from "@/components/issues/load";
import { compareIssues } from "@/components/issues/meta";
import { CompactScore, HeroScore, type ScoreTileData } from "@/components/home/score-tile";
import { TopActions } from "@/components/home/top-actions";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Home" };

const DAY_MS = 86_400_000;
const HERO: readonly ScoreKey[] = ["bot_readability", "site_health"];
// Lab or ratio numbers are estimates; everything else is counted directly.
const ESTIMATED: Partial<Record<ScoreKey, true>> = { bot_readability: true, lcp_ms: true };
const UNLOCK: Record<ScoreKey, NonNullable<ScoreTileData["unlock"]>> = {
  bot_readability: { icon: "scan", text: "Lens measures this on the first full scan." },
  site_health: { icon: "scan", text: "Appears after the first full scan runs the problem library." },
  ai_sov: { icon: "key", text: "Oracle needs an AI assistant key to ask the buyer questions." },
  citation_share: { icon: "key", text: "Oracle needs an AI assistant key to see which pages AI links to." },
  fact_conflicts: { icon: "facts", text: "Ledger needs facts in the Fact Registry to compare." },
  lcp_ms: { icon: "scan", text: "Sprinter measures this with Lighthouse on the next full scan." },
  avg_position: { icon: "plug", text: "Connect Search Console to see rankings. Radar needs it." },
  click_rate: { icon: "plug", text: "Connect Search Console to see how often people click. Radar needs it." },
};
const SCORE_COLUMNS = `date, is_baseline, ${SCORES.map((s) => s.key).join(", ")}`;

type ScoreRow = { date: string; is_baseline: boolean } & Record<ScoreKey, number | string | null>;

/** Where a site ranks now against where it started, each end averaged over a four week window. */
type PositionSummary = {
  recent_position: number | string | null;
  recent_impressions: number | null;
  baseline_position: number | string | null;
  baseline_impressions: number | null;
  baseline_from: string | null;
  baseline_to: string | null;
};

const num = (v: number | string | null | undefined): number | null =>
  v === null || v === undefined || v === "" ? null : Number(v);

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function weekSentence(found: number, live: number, rollbacks: number): string {
  if (!found && !live && !rollbacks)
    return "A quiet week: no new issues, no fixes went live and nothing was rolled back.";
  const a = found ? `found ${plural(found, "new issue", "new issues")}` : "found no new issues";
  const b = live ? `put ${plural(live, "fix", "fixes")} live` : "put no fixes live";
  const c = rollbacks ? `rolled back ${plural(rollbacks, "change", "changes")}` : "rolled nothing back";
  return `In the last 7 days Autopilot ${a}, ${b} and ${c}.`;
}

export default async function SiteHome({ params }: { params: Promise<{ org: string; siteId: string }> }) {
  const { org, siteId } = await params;
  const basePath = `/${org}/sites/${siteId}`;
  const sb = await supabaseServer();
  const now = Date.now();
  const weekAgo = new Date(now - 7 * DAY_MS).toISOString();
  const monthAgo = new Date(now - 30 * DAY_MS).toISOString().slice(0, 10);
  const count = { count: "exact", head: true } as const;

  // RLS scopes every query to members, so they run alongside the membership check.
  const [
    ctx,
    { data: series },
    { data: latestRows },
    { data: baselineRows },
    { count: openConflicts },
    { count: factCount },
    { count: foundThisWeek },
    { count: liveThisWeek },
    { count: rollbacksThisWeek },
    { data: positionRows },
    issues,
  ] = await Promise.all([
    requireSite(org, siteId),
    sb.from("scores_daily").select(SCORE_COLUMNS).eq("site_id", siteId).gte("date", monthAgo).order("date"),
    sb
      .from("scores_daily")
      .select(SCORE_COLUMNS)
      .eq("site_id", siteId)
      .order("date", { ascending: false })
      .limit(1),
    sb
      .from("scores_daily")
      .select(SCORE_COLUMNS)
      .eq("site_id", siteId)
      .eq("is_baseline", true)
      .order("date")
      .limit(1),
    sb.from("fact_conflicts").select("id", count).eq("site_id", siteId).eq("status", "open"),
    sb.from("facts").select("id", count).eq("site_id", siteId),
    sb.from("issues").select("id", count).eq("site_id", siteId).gte("first_seen_at", weekAgo),
    sb.from("fixes").select("id", count).eq("site_id", siteId).gte("live_at", weekAgo),
    sb.from("rollbacks").select("id", count).eq("site_id", siteId).gte("created_at", weekAgo),
    sb.from("search_position_summary").select("*").eq("site_id", siteId).limit(1),
    loadIssues(sb, siteId),
  ]);

  const rows = (series ?? []) as unknown as ScoreRow[];
  const latest = ((latestRows ?? []) as unknown as ScoreRow[])[0] ?? null;
  const base = ((baselineRows ?? []) as unknown as ScoreRow[])[0] ?? null;
  const position = ((positionRows ?? []) as unknown as PositionSummary[])[0] ?? null;

  const tile = (meta: ScoreMeta): ScoreTileData => {
    let value = num(latest?.[meta.key]);
    // Fact Consistency is the live count of open conflicts once Ledger has something to compare.
    if (meta.key === "fact_conflicts" && (value !== null || (factCount ?? 0) > 0 || (openConflicts ?? 0) > 0))
      value = openConflicts ?? 0;
    let baseValue = num(base?.[meta.key]);
    let baseDate = base?.date ?? null;
    // A ranking is an average over impressions, so one day on a small site is noise: this site had
    // days carrying three impressions. Both ends come from four week windows instead, averaged the
    // way Google averages them, and the window dates are what the tile names as the starting point.
    if (meta.key === "avg_position" && position) {
      value = num(position.recent_position) ?? value;
      baseValue = num(position.baseline_position);
      baseDate = position.baseline_from;
    }
    return {
      meta,
      value,
      series: rows.flatMap((r) => {
        const v = num(r[meta.key]);
        return v === null ? [] : [{ date: r.date, value: v }];
      }),
      baseline: baseDate && baseValue !== null ? { value: baseValue, date: baseDate } : null,
      atBaseline:
        !!base && latest?.date === base.date && (meta.key !== "fact_conflicts" || value === baseValue),
      verified: !ESTIMATED[meta.key],
      unlock: value === null ? UNLOCK[meta.key] : null,
    };
  };
  const tiles = SCORES.map(tile);
  const heroes = tiles.filter((t) => HERO.includes(t.meta.key));
  const strip = tiles.filter((t) => !HERO.includes(t.meta.key));

  const open = issues.filter((i) => i.status === "open" || i.status === "regressed").sort(compareIssues);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[24px] leading-8 font-semibold">{ctx.site.domain}</h1>
            <p className="text-[14px] text-muted">
              {base
                ? `Scores measured against your starting point on ${new Date(base.date).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}.`
                : "Scores start at the first full scan."}
            </p>
          </div>
          <Link
            href={`${basePath}/agents`}
            className="touch-target inline-flex h-9 items-center rounded-[8px] border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-line-strong"
          >
            Watch the agents work
          </Link>
        </div>
        <div className="border-l-2 border-accent pl-4">
          <h2 className="text-[13px] font-medium text-muted">What changed this week</h2>
          <p className="mt-1 max-w-[64ch] text-[18px] leading-7 font-medium sm:text-[20px]">
            {weekSentence(foundThisWeek ?? 0, liveThisWeek ?? 0, rollbacksThisWeek ?? 0)}
          </p>
        </div>
      </header>

      <section aria-labelledby="scores-heading" className="flex flex-col gap-4">
        <h2 id="scores-heading" className="sr-only">
          Scores
        </h2>
        <div className="grid gap-4 xl:grid-cols-12">
          <div className="grid gap-4 md:grid-cols-2 xl:col-span-8">
            {heroes.map((t) => (
              <HeroScore key={t.meta.key} tile={t} />
            ))}
          </div>
          <div className="xl:col-span-4">
            <TopActions actions={open.slice(0, 3)} openCount={open.length} basePath={basePath} />
          </div>
        </div>
        <div className="grid gap-px overflow-hidden rounded-[10px] border border-line bg-line sm:grid-cols-2 lg:grid-cols-5">
          {strip.map((t, i) => (
            <CompactScore
              key={t.meta.key}
              tile={t}
              className={cn(
                i === strip.length - 1 && strip.length % 2 === 1 && "sm:col-span-2 lg:col-span-1",
              )}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
