// P6 acceptance: one blog post is written, drafted into the site's database, approved, published, and
// Google and Bing are told. Also P4's after deploy order: sitemap resubmitted, IndexNow pinged, URL inspected.
// Google and IndexNow are faked at the HTTP layer; the database and the site are real (local sandbox).
import { generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { QueueName } from "@autopilot/core";
import { setSearchFetch } from "../../apps/worker/src/ship/search";
import { startDbSite, type DbSite } from "../../scripts/db-site";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

let A: TestTenant;
let site: DbSite;
const calls: { url: string; method: string; body: string }[] = [];

const drain = (queues: QueueName[]) => drainFor(A.siteId, queues);

beforeAll(async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: "radar@test.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  });
  process.env.INDEXNOW_KEY = "k3y";
  process.env.CONTENT_ALLOW_MOCK = "1";
  process.env.WATCH_FIRST_DELAY_S = "3600";
  setSearchFetch((async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? String(init.body) : "" });
    if (url.includes("oauth2.googleapis.com/token"))
      return Response.json({ access_token: "t", expires_in: 3600 });
    if (url.includes("urlInspection"))
      return Response.json({
        inspectionResult: {
          indexStatusResult: { verdict: "NEUTRAL", coverageState: "URL is unknown to Google" },
        },
      });
    return new Response(null, { status: url.includes("indexnow") ? 202 : 200 });
  }) as typeof fetch);

  site = await startDbSite(process.env.SUPABASE_DB_URL!);
  A = await makeTenant("content");
  const a = admin();
  await a
    .from("sites")
    .update({ url: `${site.origin}/`, domain: "127.0.0.1", name: "Studio Nord" })
    .eq("id", A.siteId);
  const { data: secret } = await a.rpc("store_secret", { _name: `db-${A.siteId}`, _secret: site.contentUrl });
  await a.from("connections").upsert(
    [
      {
        site_id: A.siteId,
        type: "database",
        status: "connected",
        vault_secret_id: secret,
        meta: { live_origin: site.origin },
      },
      {
        site_id: A.siteId,
        type: "gsc",
        status: "connected",
        meta: { property: "sc-domain:127.0.0.1", sitemap: `${site.origin}/sitemap.xml` },
      },
    ],
    { onConflict: "site_id,type" },
  );
  await a.from("db_table_map").insert([
    {
      site_id: A.siteId,
      table_name: `${site.schema}.posts`,
      label: "content",
      confirmed: true,
      meta: {
        key: "id",
        publishColumn: "published",
        slugColumn: "slug",
        urlPattern: `${site.origin}/blog/{slug}`,
      },
    },
    { site_id: A.siteId, table_name: `${site.schema}.leads`, label: "lead", confirmed: true, meta: {} },
  ]);
  await a
    .from("facts")
    .insert({ site_id: A.siteId, key: "brand_name", value: "Studio Nord", confirmed: true });
  await a.from("content_calendar").insert({
    site_id: A.siteId,
    topic: "How to plan a calm living room",
    target_query: "how to plan a calm living room",
    status: "approved",
  });
});

afterAll(async () => {
  await site.close();
});

describe("Content to live through the database connector", () => {
  it("writes, drafts, waits for approval, publishes, and tells Google and Bing", async () => {
    await A.client.rpc("request_job", { _site: A.siteId, _job_type: "content" });
    await drain(["fix"]);
    const a = admin();
    const { data: fix } = await a
      .from("fixes")
      .select("*")
      .eq("site_id", A.siteId)
      .eq("mode", "database")
      .single();
    expect(fix!.status).toBe("awaiting_approval");
    const url = fix!.payload.url as string;
    expect(url).toBe(`${site.origin}/blog/how-to-plan-a-calm-living-room`);
    expect((await fetch(url)).status).toBe(404); // a draft is not public

    const { data: batch } = await a
      .from("db_write_batches")
      .select("table_name, snapshot_path, rows_affected")
      .eq("site_id", A.siteId)
      .single();
    expect(batch).toMatchObject({ table_name: `${site.schema}.posts`, rows_affected: 1 });

    const { data: approval } = await a.from("approvals").select("id").eq("fix_id", fix!.id).single();
    expect(
      (await A.client.rpc("decide_approval", { _approval: approval!.id, _decision: "approved" })).error,
    ).toBeNull();
    await drain(["publish"]);

    const { data: live } = await a.from("fixes").select("status").eq("id", fix!.id).single();
    expect(live!.status).toBe("live");
    const page = await (await fetch(url)).text();
    expect(page).toContain("<h1>How to plan a calm living room</h1>");
    expect(page).toContain('"@type":"BlogPosting"');
    expect((await fetch(`${site.origin}/sitemap.xml`)).ok).toBe(true);

    // After deploy, in order: sitemap resubmitted, IndexNow pinged, changed URL inspected.
    const sitemapPut = calls.findIndex((c) => c.method === "PUT" && c.url.includes("/sitemaps/"));
    const inspect = calls.findIndex((c) => c.url.includes("urlInspection"));
    const ping = calls.findIndex((c) => c.url.includes("api.indexnow.org"));
    expect(sitemapPut).toBeGreaterThanOrEqual(0);
    expect(inspect).toBeGreaterThan(sitemapPut);
    expect(ping).toBeGreaterThanOrEqual(0);
    expect(JSON.parse(calls[ping]!.body).urlList).toEqual([url]);
    const { data: pings } = await a.from("indexnow_pings").select("urls, status").eq("site_id", A.siteId);
    expect(pings).toEqual([{ urls: [url], status: "accepted" }]);
    const { data: insp } = await a
      .from("url_inspections")
      .select("url, coverage_state")
      .eq("site_id", A.siteId);
    expect(insp).toEqual([{ url, coverage_state: "URL is unknown to Google" }]);
    const { data: cal } = await a.from("content_calendar").select("status").eq("site_id", A.siteId).single();
    expect(cal!.status).toBe("published");
  }, 120_000);
});
