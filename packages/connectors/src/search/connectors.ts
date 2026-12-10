// Search Console, Bing IndexNow and Google Analytics 4 connectors (spec section 12).
// They speak SearchConnector and write through a SearchSink, so they never depend on the database client.
import type { SearchConnector } from "@autopilot/core";
import type { Fetch, GoogleAuth } from "./google-auth";

export interface GscRow {
  date: string;
  page: string;
  query: string;
  country: string;
  device: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

export interface InspectionRow {
  url: string;
  verdict: string | null;
  coverage_state: string | null;
  google_canonical: string | null;
  user_canonical: string | null;
  rich_results: unknown;
}

export interface Ga4Row {
  date: string;
  channel: string;
  source: string;
  page: string;
  sessions: number;
  conversions: number;
}

export interface SearchSink {
  gscRows(siteId: string, rows: GscRow[]): Promise<void>;
  inspections(siteId: string, rows: InspectionRow[]): Promise<void>;
  indexNow(siteId: string, urls: string[], status: string): Promise<void>;
  ga4Rows(siteId: string, rows: Ga4Row[]): Promise<void>;
  log(siteId: string, message: string): Promise<void>;
}

/** One day's real search figures, with nothing left out. */
export interface DailyTotal {
  date: string;
  clicks: number;
  impressions: number;
  position: number;
}

const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters";
const GA_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
/** URL Inspection allows 2,000 calls per property per day; keep per deploy use small (spec section 12). */
export const MAX_INSPECTIONS_PER_DEPLOY = 20;

export class GscConnector implements SearchConnector {
  readonly kind = "gsc" as const;
  constructor(
    private readonly auth: GoogleAuth,
    private readonly property: string, // "sc-domain:example.com" or "https://example.com/"
    private readonly sitemapUrl: string,
    private readonly sink: SearchSink,
  ) {}

  private base() {
    return `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(this.property)}`;
  }

  /**
   * Pulls every day between two dates in one pass.
   *
   * Search Console keeps sixteen months of history and will return it all, but only if the date is
   * asked for as a dimension. Asking for one day at a time, which is what pullDaily does, means a
   * site that has never had the daily job run has no history at all: there is nothing to backfill
   * from because nothing was ever stored.
   */
  async pullRange(siteId: string, startDate: string, endDate: string): Promise<number> {
    const rows: GscRow[] = [];
    for (let startRow = 0; startRow < 100_000; startRow += 5000) {
      const j = await this.auth.call<{
        rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[];
      }>(GSC_SCOPE, "POST", `${this.base()}/searchAnalytics/query`, {
        startDate,
        endDate,
        dimensions: ["date", "page", "query", "country", "device"],
        rowLimit: 5000,
        startRow,
        dataState: "final",
      });
      for (const r of j.rows ?? []) {
        const [date = "", page = "", query = "", country = "", device = ""] = r.keys;
        rows.push({
          date,
          page,
          query,
          country,
          device,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        });
      }
      if ((j.rows?.length ?? 0) < 5000) break;
    }
    await this.sink.gscRows(siteId, rows);
    return rows.length;
  }

  /**
   * The true clicks and impressions per day, including the queries Google will not name.
   *
   * Asking with the query dimension returns only the named subset, which for a small site can be a
   * tenth of the real figure. Asking without it returns everything, so this is what a person should
   * be shown as their traffic.
   */
  async pullTotals(startDate: string, endDate: string): Promise<DailyTotal[]> {
    const j = await this.auth.call<{
      rows?: { keys: string[]; clicks: number; impressions: number; position: number }[];
    }>(GSC_SCOPE, "POST", `${this.base()}/searchAnalytics/query`, {
      startDate,
      endDate,
      dimensions: ["date"],
      rowLimit: 1000,
      dataState: "final",
    });
    return (j.rows ?? []).map((r) => ({
      date: r.keys[0] ?? "",
      clicks: r.clicks,
      impressions: r.impressions,
      position: r.position,
    }));
  }

  async pullDaily(siteId: string, date: string): Promise<void> {
    const rows: GscRow[] = [];
    for (let startRow = 0; startRow < 25_000; startRow += 5000) {
      const j = await this.auth.call<{
        rows?: { keys: string[]; clicks: number; impressions: number; ctr: number; position: number }[];
      }>(GSC_SCOPE, "POST", `${this.base()}/searchAnalytics/query`, {
        startDate: date,
        endDate: date,
        dimensions: ["page", "query", "country", "device"],
        rowLimit: 5000,
        startRow,
        dataState: "final",
      });
      for (const r of j.rows ?? []) {
        const [page = "", query = "", country = "", device = ""] = r.keys;
        rows.push({
          date,
          page,
          query,
          country,
          device,
          clicks: r.clicks,
          impressions: r.impressions,
          ctr: r.ctr,
          position: r.position,
        });
      }
      if ((j.rows?.length ?? 0) < 5000) break;
    }
    await this.sink.gscRows(siteId, rows);
  }

  async afterDeploy(siteId: string, changedUrls: string[]): Promise<void> {
    await this.auth.call(GSC_SCOPE, "PUT", `${this.base()}/sitemaps/${encodeURIComponent(this.sitemapUrl)}`);
    await this.sink.log(siteId, `Sitemap resubmitted to Search Console: ${this.sitemapUrl}`);
    const rows: InspectionRow[] = [];
    for (const url of changedUrls.slice(0, MAX_INSPECTIONS_PER_DEPLOY)) rows.push(await this.inspect(url));
    await this.sink.inspections(siteId, rows);
  }

  async inspect(url: string): Promise<InspectionRow> {
    const j = await this.auth.call<{
      inspectionResult?: {
        indexStatusResult?: {
          verdict?: string;
          coverageState?: string;
          googleCanonical?: string;
          userCanonical?: string;
        };
        richResultsResult?: unknown;
      };
    }>(GSC_SCOPE, "POST", "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
      inspectionUrl: url,
      siteUrl: this.property,
    });
    const s = j.inspectionResult?.indexStatusResult;
    return {
      url,
      verdict: s?.verdict ?? null,
      coverage_state: s?.coverageState ?? null,
      google_canonical: s?.googleCanonical ?? null,
      user_canonical: s?.userCanonical ?? null,
      rich_results: j.inspectionResult?.richResultsResult ?? null,
    };
  }
}

/** IndexNow (Bing, Yandex, Seznam and others). The key file must be served at the site root. */
export class IndexNowConnector implements SearchConnector {
  readonly kind = "bing" as const;
  constructor(
    private readonly host: string,
    private readonly key: string,
    private readonly sink: SearchSink,
    private readonly fetchImpl: Fetch = fetch,
    private readonly bingApiKey?: string,
    private readonly siteUrl?: string,
  ) {}

  async pullDaily(siteId: string, date: string): Promise<void> {
    if (!this.bingApiKey || !this.siteUrl) return;
    const res = await this.fetchImpl(
      `https://ssl.bing.com/webmaster/api.svc/json/GetQueryStats?siteUrl=${encodeURIComponent(this.siteUrl)}&apikey=${this.bingApiKey}`,
    );
    if (!res.ok) throw new Error(`Bing Webmaster API failed with status ${res.status}`);
    const j = (await res.json()) as {
      d?: {
        Query: string;
        Clicks: number;
        Impressions: number;
        AvgImpressionPosition: number;
        Date: string;
      }[];
    };
    await this.sink.log(siteId, `Bing query stats pulled for ${date}: ${j.d?.length ?? 0} rows`);
  }

  async afterDeploy(siteId: string, changedUrls: string[]): Promise<void> {
    const urls = changedUrls.filter((u) => new URL(u).host === this.host).slice(0, 10_000);
    if (!urls.length) return;
    const res = await this.fetchImpl("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: this.host,
        key: this.key,
        keyLocation: `https://${this.host}/${this.key}.txt`,
        urlList: urls,
      }),
    });
    await this.sink.indexNow(siteId, urls, res.ok ? "accepted" : `failed ${res.status}`);
    if (!res.ok && res.status !== 202) throw new Error(`IndexNow answered ${res.status}`);
  }
}

/** Referrer hosts that mean "a visitor came from an AI assistant" (capability C06). */
export const AI_ASSISTANT_SOURCES =
  /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|claude\.ai|you\.com|phind\.com)$/i;

export function channelFor(source: string, defaultChannel: string): string {
  return AI_ASSISTANT_SOURCES.test(source.replace(/^https?:\/\//, "").split("/")[0] ?? "")
    ? "ai_assistants"
    : defaultChannel.toLowerCase().replace(/\s+/g, "_");
}

export class Ga4Connector implements SearchConnector {
  readonly kind = "ga4" as const;
  constructor(
    private readonly auth: GoogleAuth,
    private readonly propertyId: string,
    private readonly sink: SearchSink,
  ) {}

  async pullDaily(siteId: string, date: string): Promise<void> {
    const j = await this.auth.call<{
      rows?: { dimensionValues: { value: string }[]; metricValues: { value: string }[] }[];
    }>(
      GA_SCOPE,
      "POST",
      `https://analyticsdata.googleapis.com/v1beta/properties/${this.propertyId}:runReport`,
      {
        dateRanges: [{ startDate: date, endDate: date }],
        dimensions: [
          { name: "sessionSource" },
          { name: "sessionDefaultChannelGroup" },
          { name: "landingPage" },
        ],
        metrics: [{ name: "sessions" }, { name: "conversions" }],
        limit: 10_000,
      },
    );
    const rows: Ga4Row[] = (j.rows ?? []).map((r) => {
      const [source = "", channel = "", page = ""] = r.dimensionValues.map((d) => d.value);
      return {
        date,
        source,
        channel: channelFor(source, channel),
        page,
        sessions: Number(r.metricValues[0]?.value ?? 0),
        conversions: Number(r.metricValues[1]?.value ?? 0),
      };
    });
    await this.sink.ga4Rows(siteId, rows);
  }
}
