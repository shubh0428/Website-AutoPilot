// Radar (spec sections 6, 12, 14): daily pull from Search Console, Bing and GA4, the Search Rankings score,
// and triggers T06 (clicks or position drop on a page) and T07 (a page drops out of Google's index).
import type { Db, SearchConnector } from "@autopilot/core";
import { GscConnector, parseServiceAccount } from "@autopilot/connectors";
import type { JobContext } from "../runtime/context";
import { ToolLog, withToolLog } from "../runtime/tool-log";
import { recordGoogleCheck } from "../ship/google-status";
import { searchConnectorsFor } from "../ship/search";

const DAY = 86_400_000;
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
  const email =
    parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON)?.client_email ?? "our service account";
  for (const c of pulls) {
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
    const avg = averagePosition(
      lastWeek.map((r) => ({
        impressions: r.impressions,
        position: r.position === null ? null : Number(r.position),
      })),
    );
    await db
      .from("scores_daily")
      .upsert({ site_id: site.id, date: iso(new Date()), avg_position: avg }, { onConflict: "site_id,date" });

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
