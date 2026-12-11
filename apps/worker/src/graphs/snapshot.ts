// The daily snapshot: one row per site per day holding every figure a claim is later made against.
//
// A measurement window is only worth running if the same five things are captured every day without
// anybody remembering to do it. Before this, rankings and traffic arrived only when Radar ran, the
// indexed page count was never captured at all, and the speed figure came from a separate job. A
// client asking "what changed over those three weeks" would have got a different answer depending
// on which jobs happened to have run.

import type { JobContext } from "../runtime/context";
import { searchConnectorsFor } from "../ship/search";
import { GscConnector } from "@autopilot/connectors";
import { Renderer } from "../sense/lens";
import { measurePage } from "../ship/measure";

/** Yesterday, because Search Console does not have today. */
const yesterday = (): string => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The pages a site has asked Google to index, read from its own sitemap. */
async function submittedUrls(siteUrl: string, signal?: AbortSignal): Promise<string[]> {
  const base = siteUrl.replace(/\/$/, "");
  const res = await fetch(`${base}/sitemap.xml`, signal ? { signal } : undefined);
  if (!res.ok) return [];
  const xml = await res.text();
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => (m[1] ?? "").trim()).filter(Boolean);
}

export async function snapshotGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("snapshot needs a site");
  const date = yesterday();
  const today = new Date().toISOString().slice(0, 10);
  const row: Record<string, unknown> = { site_id: site.id, date };

  await e.status("Radar", "working", "Taking today's measurements");

  // Each measure is taken on its own and a failure in one never costs the others.
  //
  // A day missed here can never be filled in: Search Console will not say later what it thought
  // yesterday, and nor will a browser. Google's inspection API answered 500 on the very first run,
  // and letting that lose the day's rankings, traffic and speed as well would be the wrong trade.

  // Rankings and traffic, straight from Google's own figures for that day.
  const { connectors } = await searchConnectorsFor(ctx);
  const gsc = connectors.find((c): c is GscConnector => c instanceof GscConnector);
  let searchNote = "no search connection";
  if (gsc) {
    try {
      const totals = await gsc.pullTotals(date, date);
      const day = totals[0];
      if (day) {
        row.clicks = day.clicks;
        row.impressions = day.impressions;
        // A day the site was never shown has no position to report, and storing one invents a number.
        row.avg_position = day.impressions > 0 ? Math.round(day.position * 100) / 100 : null;
        // Position on its own says nothing about whether the listing earns the click. This site sits
        // at position 2 for one search and has never been clicked on it, which only shows up here.
        row.click_rate =
          day.impressions > 0 ? Math.round((day.clicks / day.impressions) * 10_000) / 100 : null;
        searchNote = `${day.impressions} times shown, ${day.clicks} clicks (${row.click_rate ?? 0} percent), average position ${row.avg_position ?? "none"}`;
      } else searchNote = "Google had no figures for that day yet";
    } catch (err) {
      searchNote = `search figures could not be read: ${(err as Error).message.slice(0, 120)}`;
    }
  }

  // How many pages Google says are indexed, asked page by page because there is no total to read.
  let indexNote = "not checked";
  if (gsc) {
    const urls = await submittedUrls(site.url, ctx.signal).catch(() => [] as string[]);
    let indexed = 0;
    let asked = 0;
    for (const url of urls) {
      // One page Google will not answer about is one page missing from the count, not a lost day.
      const r = await gsc.inspect(url).catch(() => null);
      if (!r) continue;
      asked += 1;
      if (r.verdict === "PASS") indexed += 1;
      await db.from("index_checks").upsert(
        {
          site_id: site.id,
          date: today,
          url,
          verdict: r.verdict,
          coverage_state: r.coverage_state,
        },
        { onConflict: "site_id,date,url" },
      );
    }
    if (asked) {
      row.indexed_pages = indexed;
      row.submitted_pages = urls.length;
      indexNote =
        asked === urls.length
          ? `${indexed} of ${urls.length} pages indexed`
          : `${indexed} of ${urls.length} pages indexed, ${urls.length - asked} Google would not answer about today`;
    }
  }

  // Speed, measured in the browser rather than guessed.
  let speedNote = "not measured";
  const renderer = new Renderer();
  const lcp = await measurePage(renderer, site.url, ctx.signal)
    .then((m) => m.lcpMs)
    .catch(() => null)
    .finally(() => renderer.close());
  if (lcp) {
    row.lcp_ms = lcp;
    speedNote = `main content appears in ${(lcp / 1000).toFixed(1)} seconds`;
  }

  await db.from("scores_daily").upsert(row, { onConflict: "site_id,date" });

  // Any due re-check of a page we tried to get indexed, answered with what Google says now.
  const { data: due } = await db
    .from("index_rechecks")
    .select("id, url")
    .eq("site_id", site.id)
    .not("due_at", "is", null)
    .lte("due_at", new Date().toISOString())
    .is("checked_at", null);
  for (const check of due ?? []) {
    if (!gsc) break;
    // A re-check Google will not answer stays due, so it is asked again tomorrow rather than
    // recorded as though it had been answered.
    const r = await gsc.inspect(check.url as string).catch(() => null);
    if (!r) continue;
    await db
      .from("index_rechecks")
      .update({
        checked_at: new Date().toISOString(),
        after_verdict: r.verdict,
        after_coverage: r.coverage_state,
        due_at: null,
      })
      .eq("id", check.id);
  }

  await e.status("Radar", "idle", `Measured for ${date}: ${searchNote}; ${indexNote}; ${speedNote}`, {
    payload: { phase: "done" },
  });
  return { date, ...row, rechecked: (due ?? []).length };
}
