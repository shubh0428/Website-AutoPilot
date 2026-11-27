// T10 competitor publishes a new page (spec section 14): Rival reads each competitor's sitemap every day.
// The first run only records what exists; afterwards each new URL becomes an event and a content idea
// that Scribe can turn into a page proposal.
import type { JobContext } from "../../runtime/context";
import { isLocalHost, politeFetch } from "../../sense/http";
import { recordEvent, sha256, titleOf } from "./common";

const MAX_CHILD_SITEMAPS = 3;
const MAX_URLS = 5000;
const MAX_TITLE_FETCHES = 10;

const locs = (xml: string) =>
  Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi), (m) => m[1]!.replace(/&amp;/g, "&"));

/** Every page URL in a competitor's sitemaps (robots.txt Sitemap lines, else /sitemap.xml; index children up to 3). */
export async function competitorUrls(origin: string, signal: AbortSignal): Promise<string[]> {
  const get = (u: string) =>
    politeFetch(u, { signal, textOnly: true })
      .then((r) => (r.status < 400 ? r.body : ""))
      .catch(() => "");
  const robots = await get(`${origin}/robots.txt`);
  const listed = Array.from(robots.matchAll(/^\s*sitemap:\s*(\S+)/gim), (m) => m[1]!);
  const roots = listed.length ? listed.slice(0, MAX_CHILD_SITEMAPS) : [`${origin}/sitemap.xml`];
  const urls = new Set<string>();
  for (const root of roots) {
    const xml = await get(root);
    if (/<sitemapindex/i.test(xml)) {
      for (const child of locs(xml).slice(0, MAX_CHILD_SITEMAPS))
        for (const u of locs(await get(child))) urls.add(u);
    } else for (const u of locs(xml)) urls.add(u);
    if (urls.size >= MAX_URLS) break;
  }
  return [...urls].slice(0, MAX_URLS);
}

export function ideaTopic(competitor: string, title: string | null, url: string): string {
  const what = title ?? new URL(url).pathname;
  return `Competitor published: ${what}. Brief: ${competitor} added this page; check whether we answer the same question and propose a page built from our own facts.`;
}

export async function rivalWatchGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("rival_watch needs a site");
  const { data: competitors } = await db.from("competitors").select("name, domain").eq("site_id", site.id);
  if (!competitors?.length) {
    await e.status("Rival", "idle", "Add competitors so Rival can watch for their new pages");
    return { competitors: 0 };
  }
  await e.status(
    "Rival",
    "working",
    `Checking ${competitors.length} competitor sitemap${competitors.length === 1 ? "" : "s"}`,
  );
  const results: Record<string, unknown>[] = [];
  let ideas = 0;
  for (const c of competitors) {
    const domain = String(c.domain)
      .replace(/^https?:\/\//, "")
      .replace(/\/+$/, "");
    const origin = `${isLocalHost(domain.split(":")[0]!) ? "http" : "https"}://${domain}`;
    const urls = await competitorUrls(origin, signal);
    if (!urls.length) {
      results.push({ domain, urls: 0 });
      continue;
    }
    const { data: known } = await db
      .from("competitor_pages")
      .select("url")
      .eq("site_id", site.id)
      .eq("competitor_domain", domain)
      .limit(MAX_URLS);
    const seen = new Set((known ?? []).map((k) => String(k.url)));
    const baseline = seen.size === 0;
    const fresh = urls.filter((u) => !seen.has(u));
    for (let i = 0; i < fresh.length; i += 500) {
      const { error } = await db.from("competitor_pages").upsert(
        fresh.slice(i, i + 500).map((url) => ({ site_id: site.id, competitor_domain: domain, url })),
        { onConflict: "site_id,url", ignoreDuplicates: true },
      );
      if (error) throw new Error(`competitor_pages insert failed: ${error.message}`);
    }
    if (baseline) {
      await e.emit(
        "Rival",
        "thought_summary",
        `Recorded ${fresh.length} existing pages of ${c.name}; new ones will be flagged from now on`,
      );
      results.push({ domain, baseline: fresh.length });
      continue;
    }
    for (const [i, url] of fresh.entries()) {
      const title =
        i < MAX_TITLE_FETCHES
          ? await politeFetch(url, { signal, textOnly: true })
              .then((r) => (r.status < 400 ? titleOf(r.body) : null))
              .catch(() => null)
          : null;
      const topic = ideaTopic(String(c.name), title, url);
      const eventId = await recordEvent(db, {
        siteId: site.id,
        source: "rival",
        type: "competitor_page",
        payload: { competitor: domain, url, title },
        dedupe: `t10:${site.id}:${sha256(url)}`,
      });
      if (!eventId) continue;
      const { error } = await db
        .from("content_calendar")
        .insert({ site_id: site.id, topic, target_query: title, intent: "competitor_gap", status: "idea" });
      if (error) throw new Error(`content_calendar insert failed: ${error.message}`);
      ideas++;
      await e.emit("Rival", "finding", `${c.name} published ${title ?? new URL(url).pathname}`, {
        foundDelta: 1,
        payload: { url, competitor: domain },
      });
    }
    if (fresh.length)
      await e.handoff(
        "Rival",
        "Scribe",
        `Scribe has ${fresh.length} competitor page${fresh.length === 1 ? "" : "s"} to answer`,
      );
    results.push({ domain, new: fresh.length });
  }
  await e.status(
    "Rival",
    "idle",
    ideas
      ? `Found ${ideas} new competitor page${ideas === 1 ? "" : "s"}; ideas added to the content calendar`
      : "No new competitor pages today",
    { payload: { phase: "done" } },
  );
  return { competitors: results, ideas };
}
