// Search connectors for a site (Search Console, IndexNow and Bing, GA4) and the database sink they write to.
import type { Db, SearchConnector, ToolCallPayload } from "@autopilot/core";
import {
  GoogleApiError,
  GoogleAuth,
  Ga4Connector,
  GscConnector,
  IndexNowConnector,
  parseServiceAccount,
  serviceAccountProblem,
  type Fetch,
  type InspectionRow,
  type SearchSink,
} from "@autopilot/connectors";
import { generateKeyPairSync } from "node:crypto";
import type { JobContext } from "../runtime/context";
import { flag } from "../env";
import { currentToolLog, type ToolStep } from "../runtime/tool-log";

let searchFetch: Fetch = fetch;
/** Test seam: route Google and IndexNow calls through a fake HTTP layer. */
export function setSearchFetch(f: Fetch) {
  searchFetch = f;
}

/** SEARCH_MOCK=1 (local demo only): Google and IndexNow answer from memory and nothing leaves the machine. */
export const searchIsMock = () => flag("SEARCH_MOCK");
let mockReady = false;
function useSearchMock() {
  if (mockReady) return;
  mockReady = true;
  if (!process.env.GOOGLE_SERVICE_ACCOUNT_JSON) {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
      client_email: "radar@local-demo.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    });
  }
  process.env.INDEXNOW_KEY ??= "local-demo-indexnow-key";
  searchFetch = (async (u: string | URL | Request) => {
    const url = String(u);
    if (url.includes("oauth2.googleapis.com/token"))
      return Response.json({ access_token: "mock", expires_in: 3600 });
    if (url.includes("urlInspection"))
      return Response.json({
        inspectionResult: {
          indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed (mock)" },
        },
      });
    if (url.includes("searchAnalytics")) return Response.json({ rows: [] });
    return new Response(null, { status: url.includes("indexnow") ? 202 : 200 });
  }) as typeof fetch;
}

const SERVICE_NAME: Record<string, string> = {
  gsc: "Search Console",
  ga4: "Google Analytics",
  bing: "Bing",
};

/** What a Google refusal means in plain words, so a switched off API never looks like missing access. */
function googleReason(err: unknown): string | undefined {
  if (!(err instanceof GoogleApiError)) return undefined;
  if (err.kind === "api_disabled")
    return `the Google service we need is switched off on our side (status ${err.status})`;
  if (err.kind === "no_access")
    return `our service account cannot read this property yet (status ${err.status})`;
  if (err.kind === "bad_key") return `Google did not accept our service account key (status ${err.status})`;
  return `Google answered with status ${err.status}`;
}

/**
 * Wraps the calls a search connector makes to Google, Bing and IndexNow so each one shows on the
 * Agent Floor. A proxy keeps the connector itself intact, including its class.
 */
function loggedSearch<T extends SearchConnector>(connector: T, mock: boolean): T {
  const kind = connector.kind;
  const service = SERVICE_NAME[kind] ?? kind.toUpperCase();
  const mockNote = mock ? "mock, nothing left this machine" : undefined;
  const steps: Record<string, (args: unknown[]) => ToolStep> = {
    pullDaily: (a) => ({
      connector: kind as ToolCallPayload["connector"],
      action: "pull daily data",
      target: String(a[1]),
      message: `Pulled the ${service} numbers for ${String(a[1])}`,
      failMessage: `Could not read the ${service} numbers`,
      detail: mockNote,
      onError: (err) => ({ detail: googleReason(err) }),
    }),
    afterDeploy: (a) => {
      const urls = (a[1] ?? []) as string[];
      const ping = kind === "bing";
      return {
        connector: ping ? "indexnow" : (kind as ToolCallPayload["connector"]),
        action: ping ? "ping" : "resubmit sitemap",
        target: urls[0],
        message: ping
          ? `Told Bing and IndexNow about ${urls.length} changed page${urls.length === 1 ? "" : "s"}`
          : "Asked Google to read the sitemap again",
        failMessage: ping
          ? "Bing and IndexNow did not accept the list of changed pages"
          : "Google did not accept the sitemap",
        detail: mockNote,
        onError: (err) => ({ detail: googleReason(err) }),
      };
    },
    inspect: (a) => ({
      connector: "gsc",
      action: "inspect a URL",
      target: String(a[0]),
      message: `Asked Google how it sees ${String(a[0])}`,
      failMessage: "Could not ask Google how it sees this page",
      detail: mockNote,
      onError: (err) => ({ detail: googleReason(err) }),
    }),
  };
  return new Proxy(connector, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      const step = typeof prop === "string" ? steps[prop] : undefined;
      if (!step || typeof value !== "function") return value;
      const method = value as (...a: unknown[]) => Promise<unknown>;
      return (...args: unknown[]) => {
        const call = () => method.apply(target, args);
        const tools = currentToolLog();
        if (!tools) return call();
        return tools.run(step(args), call, (out) =>
          prop === "inspect"
            ? { detail: `Google says ${(out as InspectionRow).verdict ?? "nothing yet"}` }
            : {},
        );
      };
    },
  });
}

export function dbSink(db: Db, emit?: (msg: string) => Promise<void>): SearchSink {
  const chunked = async <T>(
    rows: T[],
    fn: (part: T[]) => PromiseLike<{ error: { message: string } | null }>,
  ) => {
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await fn(rows.slice(i, i + 500));
      if (error) throw new Error(error.message);
    }
  };
  return {
    gscRows: (siteId, rows) =>
      chunked(rows, (part) =>
        db.from("gsc_daily").upsert(
          part.map((r) => ({ site_id: siteId, ...r })),
          { onConflict: "site_id,date,page,query,country,device" },
        ),
      ),
    inspections: (siteId, rows) =>
      chunked(rows, (part) =>
        db.from("url_inspections").insert(part.map((r) => ({ site_id: siteId, ...r }))),
      ),
    indexNow: async (siteId, urls, status) => {
      await db.from("indexnow_pings").insert({ site_id: siteId, urls, status });
    },
    ga4Rows: (siteId, rows) =>
      chunked(rows, (part) =>
        db.from("ga4_daily").upsert(
          part.map((r) => ({ site_id: siteId, ...r })),
          { onConflict: "site_id,date,channel,source,page" },
        ),
      ),
    log: async (_siteId, message) => {
      await emit?.(message);
    },
  };
}

export interface SiteSearch {
  connectors: SearchConnector[];
  missing: string[]; // plain names of what is not connected
  /** A Bing Webmaster key exists (the site's own from onboarding, else ours), so Bing stats can be pulled. */
  bingStats: boolean;
}

export async function searchConnectorsFor(ctx: JobContext): Promise<SiteSearch> {
  const { db, site, emitter } = ctx;
  if (!site) return { connectors: [], missing: [], bingStats: false };
  const mock = searchIsMock();
  if (mock) useSearchMock();
  const sink = dbSink(
    db,
    emitter
      ? (m) => emitter.emit("Radar", "tool_call", mock ? `${m} (mock, nothing was sent)` : m)
      : undefined,
  );
  const { data: rows } = await db
    .from("connections")
    .select("type, status, meta, vault_secret_id")
    .eq("site_id", site.id)
    .in("type", ["gsc", "ga4", "bing"]);
  // "connecting" means the owner added our service account in onboarding; Radar's first pull confirms it.
  const conn = (t: string) =>
    rows?.find((r) => r.type === t && (r.status === "connected" || r.status === "connecting"));
  const sa = parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  // A key that is set but unusable must say so, not look like "not connected".
  const keyProblem =
    !sa && process.env.GOOGLE_SERVICE_ACCOUNT_JSON
      ? serviceAccountProblem(process.env.GOOGLE_SERVICE_ACCOUNT_JSON)
      : null;
  if (keyProblem) await emitter?.emit("Radar", "error", keyProblem);
  const out: SearchConnector[] = [];
  const missing: string[] = [];
  const host = new URL(site.url).host;

  const gsc = conn("gsc");
  if (gsc && sa) {
    const meta = gsc.meta as { property?: string; sitemap?: string };
    out.push(
      loggedSearch(
        new GscConnector(
          new GoogleAuth(sa, searchFetch),
          meta.property ?? `sc-domain:${site.domain}`,
          meta.sitemap ?? `https://${host}/sitemap.xml`,
          sink,
        ),
        mock,
      ),
    );
  } else missing.push("Search Console");

  let bingKey = process.env.BING_WEBMASTER_API_KEY;
  const bing = rows?.find((r) => r.type === "bing" && r.vault_secret_id);
  if (bing) {
    const { data: secret } = await db.rpc("read_secret", { _id: bing.vault_secret_id });
    if (typeof secret === "string" && secret) bingKey = secret;
  }
  // This site's own key, because the text file that proves the key has to sit at this site's root.
  // One key shared across clients would let any client's file vouch for another client's pages.
  const { data: keyRow } = await db.from("sites").select("indexnow_key").eq("id", site.id).maybeSingle();
  const key = (keyRow?.indexnow_key as string | null) ?? process.env.INDEXNOW_KEY;
  if (key)
    out.push(loggedSearch(new IndexNowConnector(host, key, sink, searchFetch, bingKey, site.url), mock));
  else missing.push("IndexNow");

  const ga4 = conn("ga4");
  if (ga4 && sa)
    out.push(
      loggedSearch(
        new Ga4Connector(
          new GoogleAuth(sa, searchFetch),
          String((ga4.meta as { property_id: string }).property_id),
          sink,
        ),
        mock,
      ),
    );
  return { connectors: out, missing, bingStats: !!bingKey };
}
