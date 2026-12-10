// Radar (spec sections 6, 12, 14): daily pull from Search Console, Bing and GA4, the Search Rankings score,
// and triggers T06 (clicks or position drop on a page) and T07 (a page drops out of Google's index).
import type { Db, SearchConnector } from "@autopilot/core";
import { GscConnector, parseServiceAccount } from "@autopilot/connectors";
import type { JobContext } from "../runtime/context";
import { ToolLog, withToolLog } from "../runtime/tool-log";
import { recordGoogleCheck } from "../ship/google-status";
import { searchConnectorsFor } from "../ship/search";

const DAY = 86_400_000;
/** Search Console keeps sixteen months. Asking for more returns nothing, so this is the whole of it. */
const MAX_HISTORY_DAYS = 480;
/** Below this many stored rows a site has no usable history, whatever the dates say. */
const BACKFILL_WHEN_FEWER_ROWS = 50;
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Search Console finalises data with a delay of about 3 days. */
export const GSC_LAG_DAYS = 3;

export interface PageClicks {
  page: string;
  before: number;
  after: number;
}

/** T06: pages whose clicks fell by at least 30% week on week, with enough traffic to matter. */
export function clickDrops(
  rows: { date: string; page: string; clicks: number }[],
  end: Date,
  minClicks = 20,
  drop = 0.3,
): PageClicks[] {
  const split = new Date(end.getTime() - 7 * DAY);
  const start = new Date(end.getTime() - 14 * DAY);
  const by = new Map<string, PageClicks>();
  for (const r of rows) {
    const d = new Date(r.date);
    if (d <= start || d > end) continue;
    const p = by.get(r.page) ?? { page: r.page, before: 0, after: 0 };
    if (d <= split) p.before += r.clicks;
    else p.after += r.clicks;
    by.set(r.page, p);
  }
  return [...by.values()]
    .filter((p) => p.before >= minClicks && p.after <= p.before * (1 - drop))
    .sort((a, b) => b.before - b.after - (a.before - a.after));
}

/** Impression weighted average position over the tracked queries (spec section 16, Search Rankings). */
export function averagePosition(rows: { impressions: number; position: number | null }[]): number | null {
  let w = 0;
  let s = 0;
  for (const r of rows) {
    if (r.position === null || r.impressions <= 0) continue;
    w += r.impressions;
    s += r.position * r.impressions;
  }
  return w ? Math.round((s / w) * 10) / 10 : null;
}

async function recordEvent(
  db: Db,
  siteId: string,
  type: string,
  payload: Record<string, unknown>,
  dedupe: string,
) {
  await db
    .from("events")
    .upsert(
      { site_id: siteId, source: "gsc", type, payload, dedupe_key: dedupe },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    );
}

/**
 * Turns Search Console's own reported positions into a daily ranking record.
 *
 * There is no rank tracker wired up, and a scraped position would be a guess at what Google shows
 * somebody somewhere. Search Console reports the average position Google actually gave this site for
 * each query, which is the same company's own answer and costs nothing. Recorded as coming from
 * Search Console so nobody later mistakes it for a scraped result.
 */
export async function writeRanksFromSearchConsole(
  db: JobContext["db"],
  siteId: string,
  since: string,
): Promise<number> {
  const { data: rows } = await db
    .from("gsc_daily")
    .select("date, query, page, position, impressions")
    .eq("site_id", siteId)
    .gte("date", since)
    .not("query", "is", null)
    .limit(50_000);

  // One row per word per day: the page Google showed most often for it, and the position it gave.
  const best = new Map<string, { date: string; keyword: string; url: string; position: number; impressions: number }>();
  for (const r of rows ?? []) {
    const keyword = String(r.query ?? "").trim();
    if (!keyword) continue;
    const key = `${r.date}|${keyword}`;
    const impressions = Number(r.impressions ?? 0);
    const current = best.get(key);
    if (!current || impressions > current.impressions)
      best.set(key, {
        date: String(r.date),
        keyword,
        url: String(r.page ?? ""),
        position: Math.round(Number(r.position ?? 0)),
        impressions,
      });
  }

  const ranks = [...best.values()].map((b) => ({
    site_id: siteId,
    keyword: b.keyword,
    engine: "google",
    location: "",
    position: b.position,
    url: b.url,
    date: b.date,
  }));

  for (let i = 0; i < ranks.length; i += 500) {
    const { error } = await db
      .from("rank_daily")
      .upsert(ranks.slice(i, i + 500), { onConflict: "site_id,keyword,engine,location,date" });
    if (error) throw new Error(`could not record daily positions: ${error.message}`);
  }
  return ranks.length;
}

export async function radarGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const e = ctx.emitter;
  if (!ctx.site || !e) throw new Error("radar needs a site");
  return withToolLog(new ToolLog(e, "Radar"), () => radarSteps(ctx));
}

async function radarSteps(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("radar needs a site");
  const { connectors, missing, bingStats } = await searchConnectorsFor(ctx);
  const pulls = connectors.filter((c: SearchConnector) => c.kind !== "bing" || bingStats);
  if (!connectors.some((c) => c.kind === "gsc")) {
    await e.status("Radar", "blocked", "Connect Search Console to see clicks, rankings and indexing", {
      blockedBy: "gsc",
    });
  }
  const date = iso(new Date(Date.now() - GSC_LAG_DAYS * DAY));
  const done: string[] = [];

  // A site with almost no history has never had this job run, so pulling yesterday alone leaves the
  // dashboard with one day and nothing to compare against. Search Console keeps sixteen months, so
  // the first run takes all of it. Asked for explicitly with {"backfill": true} as well.
  const input = (ctx.msg.input ?? {}) as { backfill?: boolean; backfillDays?: number };
  const { count: historyRows } = await db
    .from("gsc_daily")
    .select("id", { count: "exact", head: true })
    .eq("site_id", site.id);
  const needsBackfill = input.backfill === true || (historyRows ?? 0) < BACKFILL_WHEN_FEWER_ROWS;
  const gscConnector = connectors.find((c): c is GscConnector => c instanceof GscConnector);
  let backfilled = 0;

  if (needsBackfill && gscConnector) {
    const days = Math.min(input.backfillDays ?? MAX_HISTORY_DAYS, MAX_HISTORY_DAYS);
    const from = iso(new Date(Date.now() - days * DAY));
    await e.status(
      "Radar",
      "working",
      `Reading your whole search history, ${from} to ${date}. This happens once.`,
    );
    try {
      backfilled = await gscConnector.pullRange(site.id, from, date);
      done.push("gsc");
      await recordGoogleCheck(db, site.id, "gsc", { ok: true });
      const ranksWritten = await writeRanksFromSearchConsole(db, site.id, from);

      // The real figures, including the queries Google will not name, so nobody is shown a tenth of
      // their own traffic.
      const totals = await gscConnector.pullTotals(from, date);
      for (let i = 0; i < totals.length; i += 200) {
        await db.from("scores_daily").upsert(
          totals.slice(i, i + 200).map((t) => ({
            site_id: site.id,
            date: t.date,
            clicks: t.clicks,
            impressions: t.impressions,
            avg_position: Math.round(t.position * 100) / 100,
          })),
          { onConflict: "site_id,date" },
        );
      }
      await e.emit(
        "Radar",
        "finding",
        `I read your search history back to ${from}: ${totals.length} days of traffic and ${ranksWritten} daily positions for the words you show up for.`,
      );
    } catch (err) {
      await e.emit("Radar", "error", `Could not read your search history: ${(err as Error).message}`);
    }
  }
  const email =
    parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON)?.client_email ?? "our service account";
  for (const c of pulls) {
    // The backfill already covered Search Console, right up to the same day.
    if (backfilled > 0 && c.kind === "gsc") continue;
    await e.status("Radar", "working", `Pulling ${c.kind.toUpperCase()} data for ${date}`);
    // The first good pull confirms a card the owner set up in onboarding; a failed one says what is missing.
    const google = c.kind === "gsc" || c.kind === "ga4" ? c.kind : null;
    try {
      await c.pullDaily(site.id, date);
      done.push(c.kind);
      if (google) await recordGoogleCheck(db, site.id, google, { ok: true });
      else
        await db
          .from("connections")
          .update({ status: "connected" })
          .eq("site_id", site.id)
          .eq("type", c.kind)
          .eq("status", "connecting");
    } catch (err) {
      await e.emit("Radar", "error", `${c.kind.toUpperCase()} pull failed: ${(err as Error).message}`);
      if (google) await recordGoogleCheck(db, site.id, google, { ok: false, err, email });
      else
        await db
          .from("connections")
          .update({ status: "needs_attention" })
          .eq("site_id", site.id)
          .eq("type", c.kind)
          .eq("status", "connecting");
    }
  }

  const triggers: Record<string, unknown>[] = [];
  if (done.includes("gsc")) {
    const end = new Date(date);
    const since = iso(new Date(end.getTime() - 28 * DAY));
    const { data: rows } = await db
      .from("gsc_daily")
      .select("date, page, query, clicks, impressions, position")
      .eq("site_id", site.id)
      .gte("date", since)
      .limit(50_000);
    const lastWeek = (rows ?? []).filter((r) => new Date(r.date).getTime() > end.getTime() - 7 * DAY);
    // A seven day rolling average used to be written onto today's row. It is not today's position,
    // and today's row has no impressions of its own to weigh it against, so the daily series ended
    // up carrying a figure like 18.7 on a day the site was never shown. Each day now keeps the
    // figure Google reports for that day, and the windows are worked out when they are read.

    // T06
    for (const d of clickDrops(rows ?? [], end)) {
      await recordEvent(db, site.id, "clicks_drop", { ...d }, `t06-${site.id}-${d.page}-${date}`);
      await e.emit(
        "Radar",
        "finding",
        `Clicks to ${new URL(d.page).pathname} fell from ${d.before} to ${d.after} in a week. Strategist will look for the cause.`,
        {
          foundDelta: 1,
          payload: { trigger: "T06", ...d },
        },
      );
      triggers.push({ trigger: "T06", ...d });
    }

    // T07: inspect the most clicked pages (quota friendly) and compare with the previous verdict.
    const gsc = connectors.find((c): c is GscConnector => c instanceof GscConnector);
    const top = [...new Set(lastWeek.sort((a, b) => b.clicks - a.clicks).map((r) => r.page))].slice(0, 10);
    for (const url of top) {
      if (!gsc) break;
      const { data: prev } = await db
        .from("url_inspections")
        .select("verdict, coverage_state")
        .eq("site_id", site.id)
        .eq("url", url)
        .order("inspected_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const now = await gsc.inspect(url);
      await db.from("url_inspections").insert({ site_id: site.id, ...now });
      if (prev?.verdict === "PASS" && now.verdict !== "PASS") {
        await recordEvent(
          db,
          site.id,
          "index_drop",
          { url, before: prev.coverage_state, after: now.coverage_state },
          `t07-${site.id}-${url}-${date}`,
        );
        await e.emit(
          "Radar",
          "finding",
          `Google dropped ${new URL(url).pathname} from its index (${now.coverage_state ?? "unknown reason"}). Gatekeeper will check noindex, canonical and quality.`,
          {
            foundDelta: 1,
            payload: { trigger: "T07", url },
          },
        );
        triggers.push({ trigger: "T07", url });
      }
    }
    if (triggers.length) {
      await db.rpc("request_job", {
        _site: site.id,
        _job_type: "full_scan",
        _input: { reason: "search_drop", pages: triggers.map((t) => t.page ?? t.url) },
        _idempotency_key: `search-drop-${site.id}-${date}`,
      });
    }
  }
  await e.status(
    "Radar",
    missing.includes("Search Console") ? "blocked" : "idle",
    done.length ? `Search data updated (${done.join(", ")})` : "No search platform connected yet",
    {
      blockedBy: missing.includes("Search Console") ? "gsc" : undefined,
    },
  );
  return { date, pulled: done, missing, triggers };
}
