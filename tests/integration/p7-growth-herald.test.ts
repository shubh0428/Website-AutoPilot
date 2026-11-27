// P7 growth slice, Herald (T12, C06, C08, C09, C10, R023): blocked with the exact missing keys when nothing
// is connected; with Google Business Profile, GA4 and the SERP provider faked at the HTTP layer it drafts
// review replies, link requests, a review request and a Business Profile post (nothing is sent), suggests a
// dated fact page and adds the AI assistants channel group to GA4 once.
import { createHash, generateKeyPairSync } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GoogleAuth, parseServiceAccount } from "@autopilot/connectors";
import { AI_SOURCE_REGEX, ensureAiChannelGroup } from "../../apps/worker/src/graphs/growth/google";
import { setGrowthFetch } from "../../apps/worker/src/graphs/growth/http";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

const KEYS = ["GOOGLE_SERVICE_ACCOUNT_JSON", "SERP_API_LOGIN", "SERP_API_PASSWORD"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
const calls: { url: string; method: string; body: string }[] = [];
let channelGroups: { name: string; displayName: string; systemDefined?: boolean; groupingRule: unknown[] }[] =
  [];

const BLOG = "https://blog.example/best-calm-studios";
const NEWS = "https://news.example/studio-nord-feature";

function serviceAccount() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return JSON.stringify({
    client_email: "herald@test.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  });
}

const fakeFetch = (async (u: string | URL | Request, init?: RequestInit) => {
  const url = String(u);
  const method = init?.method ?? "GET";
  const body = init?.body ? String(init.body) : "";
  calls.push({ url, method, body });
  if (url.includes("oauth2.googleapis.com/token"))
    return Response.json({ access_token: "t", expires_in: 3600 });
  if (url.includes("mybusiness.googleapis.com")) {
    return Response.json({
      reviews: [
        {
          name: "accounts/111/locations/222/reviews/r1",
          reviewer: { displayName: "Anna Berg" },
          starRating: "FIVE",
          comment: "Lovely calm living room, thank you!",
        },
        {
          name: "accounts/111/locations/222/reviews/r2",
          reviewer: { displayName: "Ole Hansen" },
          starRating: "FOUR",
          comment: "Good work.",
          reviewReply: { comment: "Thanks Ole" },
        },
      ],
    });
  }
  if (url.includes("api.dataforseo.com")) {
    return Response.json({
      tasks: [
        {
          result: [
            {
              items: [
                { type: "organic", url: BLOG, title: "The best calm interior studios" },
                { type: "organic", url: NEWS, title: "Studio Nord feature" },
                { type: "organic", url: "https://www.facebook.com/studionord", title: "Studio Nord" },
                { type: "people_also_ask" },
              ],
            },
          ],
        },
      ],
    });
  }
  if (url.includes("analyticsadmin.googleapis.com")) {
    if (method === "GET") return Response.json({ channelGroups });
    const created = { ...JSON.parse(body), name: "properties/999/channelGroups/2" };
    channelGroups.push(created);
    return Response.json(created);
  }
  if (url === BLOG)
    return new Response("<html><body><p>Studio Nord does calm homes.</p></body></html>", { status: 200 });
  if (url === NEWS)
    return new Response('<html><body><a href="https://herald-site.example/">Studio Nord</a></body></html>', {
      status: 200,
    });
  return new Response("not found", { status: 404 });
}) as typeof fetch;

let blocked: TestTenant;
let B: TestTenant;

beforeAll(async () => {
  for (const k of KEYS) delete process.env[k];
  blocked = await makeTenant("herald-blocked");
  B = await makeTenant("herald");
  const a = admin();
  await a
    .from("sites")
    .update({ url: "https://herald-site.example/", domain: "herald-site.example", name: "Studio Nord" })
    .eq("id", B.siteId);
  await a
    .from("facts")
    .insert({ site_id: B.siteId, key: "brand_name", value: "Studio Nord", confirmed: true });
  await a.from("connections").upsert(
    [
      {
        site_id: B.siteId,
        type: "gbp",
        status: "connected",
        meta: { account_id: "111", location_id: "222", place_id: "PLACE1" },
      },
      { site_id: B.siteId, type: "ga4", status: "connected", meta: { property_id: "999" } },
    ],
    { onConflict: "site_id,type" },
  );
  await a.from("events").insert({
    site_id: B.siteId,
    source: "user",
    type: "launch",
    payload: { title: "our new Aarhus studio", detail: "Opening on 1 December." },
  });
  await a.from("issues").insert({
    site_id: B.siteId,
    rule_id: "R023",
    fingerprint: "R023-oracle-test",
    severity: "critical",
    title_plain: "AI assistants state wrong facts when asked about Studio Nord",
    owner_agent: "Herald",
  });
  await drainFor(B.siteId, ["diagnose"]); // the confirmed brand fact queued a T04 Ledger run
}, 120_000);

afterAll(() => {
  setGrowthFetch(null);
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("Herald without keys", () => {
  it("reports blocked with exactly what is missing and drafts nothing", async () => {
    await admin().rpc("request_job", { _site: blocked.siteId, _job_type: "herald", _input: {} });
    await drainFor(blocked.siteId, ["oracle"]);
    const { data: status } = await admin()
      .from("agent_status")
      .select("state, blocked_by, current_task_plain")
      .eq("site_id", blocked.siteId)
      .eq("agent", "Herald")
      .single();
    expect(status!.state).toBe("blocked");
    expect(status!.blocked_by).toBe("gbp, GOOGLE_SERVICE_ACCOUNT_JSON, SERP_API_LOGIN");
    expect(status!.current_task_plain).toContain("set SERP_API_LOGIN and SERP_API_PASSWORD");
    const { count } = await admin()
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("site_id", blocked.siteId);
    expect(count).toBe(0);
  });
});

describe("Herald with faked Google and SERP APIs", () => {
  beforeAll(() => {
    process.env.GOOGLE_SERVICE_ACCOUNT_JSON = serviceAccount();
    process.env.SERP_API_LOGIN = "login";
    process.env.SERP_API_PASSWORD = "password";
    channelGroups = [
      {
        name: "properties/999/channelGroups/1",
        displayName: "Default Channel Group",
        systemDefined: true,
        groupingRule: [{ displayName: "Direct", expression: {} }],
      },
    ];
    setGrowthFetch(fakeFetch);
  });

  it("drafts review replies, link requests, a profile post and a fact page idea, and adds the GA4 channel once", async () => {
    await admin().rpc("request_job", { _site: B.siteId, _job_type: "herald", _input: {} });
    await drainFor(B.siteId, ["oracle"]);
    const a = admin();

    const { data: reviews } = await a
      .from("reviews")
      .select("author, rating, replied, reply_draft")
      .eq("site_id", B.siteId)
      .order("author");
    expect(reviews).toHaveLength(2);
    expect(reviews![0]).toMatchObject({ author: "Anna Berg", rating: 5, replied: false });
    expect(reviews![0]!.reply_draft).toContain("Studio Nord");
    expect(reviews![1]).toMatchObject({ author: "Ole Hansen", replied: true, reply_draft: null });

    const { data: mentions } = await a
      .from("mentions")
      .select("url, linked, outreach_status")
      .eq("site_id", B.siteId)
      .order("url");
    expect(mentions).toEqual([
      { url: BLOG, linked: false, outreach_status: "drafted" },
      { url: NEWS, linked: true, outreach_status: "none" },
    ]);

    const { data: messages } = await a
      .from("messages")
      .select("channel, purpose, to_label, subject, body, status")
      .eq("site_id", B.siteId);
    const by = (p: string) => messages!.filter((m) => m.purpose === p);
    expect(messages!.every((m) => m.status === "draft")).toBe(true);
    expect(by("review_reply")).toEqual([
      expect.objectContaining({ channel: "gbp", to_label: "accounts/111/locations/222/reviews/r1" }),
    ]);
    expect(by("outreach")).toEqual([expect.objectContaining({ channel: "email", to_label: "blog.example" })]);
    expect(by("outreach")[0]!.body).toContain("https://herald-site.example/");
    expect(by("gbp_post")).toEqual([
      expect.objectContaining({
        channel: "gbp",
        body: "New from Studio Nord: our new Aarhus studio. Opening on 1 December.",
      }),
    ]);

    const { data: launch } = await a
      .from("events")
      .select("processed")
      .eq("site_id", B.siteId)
      .eq("type", "launch")
      .single();
    expect(launch!.processed).toBe(true);
    const { data: ideas } = await a.from("content_calendar").select("topic, status").eq("site_id", B.siteId);
    expect(ideas).toHaveLength(1);
    expect(ideas![0]!.topic).toMatch(/^Studio Nord facts: key details, updated \d{1,2} \w+ \d{4}$/);
    expect(ideas![0]!.status).toBe("idea");

    const posts = calls.filter((c) => c.method === "POST" && c.url.includes("analyticsadmin"));
    expect(posts).toHaveLength(1);
    expect(posts[0]!.url).toBe("https://analyticsadmin.googleapis.com/v1alpha/properties/999/channelGroups");
    const group = JSON.parse(posts[0]!.body);
    expect(group.displayName).toBe("AI assistants");
    expect(group.groupingRule.map((r: { displayName: string }) => r.displayName)).toEqual([
      "AI assistants",
      "Direct",
    ]);
    expect(JSON.stringify(group)).toContain(JSON.stringify(AI_SOURCE_REGEX).slice(1, -1));
    const { data: ga4 } = await a
      .from("connections")
      .select("meta")
      .eq("site_id", B.siteId)
      .eq("type", "ga4")
      .single();
    expect(ga4!.meta).toMatchObject({
      property_id: "999",
      ai_channel_created: true,
      ai_channel_group: "properties/999/channelGroups/2",
    });

    const { data: status } = await a
      .from("agent_status")
      .select("state")
      .eq("site_id", B.siteId)
      .eq("agent", "Herald")
      .single();
    expect(status!.state).toBe("idle");

    // A second daily run finds nothing new and does not create the channel group again.
    await a.rpc("request_job", { _site: B.siteId, _job_type: "herald", _input: {} });
    await drainFor(B.siteId, ["oracle"]);
    const { count: msgCount } = await a
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("site_id", B.siteId);
    expect(msgCount).toBe(messages!.length);
    const { count: reviewCount } = await a
      .from("reviews")
      .select("id", { count: "exact", head: true })
      .eq("site_id", B.siteId);
    expect(reviewCount).toBe(2);
    expect(calls.filter((c) => c.method === "POST" && c.url.includes("analyticsadmin"))).toHaveLength(1);
  }, 120_000);

  it("drafts a review request after a closed deal without storing the contact", async () => {
    const contactHash = createHash("sha256").update("anna@example.com").digest("hex");
    const deal = {
      deal_closed: { contact_hash: contactHash, contact_label: "anna@example.com", channel: "email" },
    };
    await admin().rpc("request_job", { _site: B.siteId, _job_type: "herald", _input: deal });
    await admin().rpc("request_job", { _site: B.siteId, _job_type: "herald", _input: deal }); // the same customer twice
    await drainFor(B.siteId, ["oracle"]);
    const { data: requests } = await admin()
      .from("messages")
      .select("*")
      .eq("site_id", B.siteId)
      .eq("purpose", "review_request");
    expect(requests).toHaveLength(1);
    expect(requests![0]).toMatchObject({
      channel: "email",
      to_hash: contactHash,
      to_label: "a***@example.com",
      status: "draft",
    });
    expect(requests![0]!.body).toContain("https://search.google.com/local/writereview?placeid=PLACE1");
    expect(JSON.stringify(requests)).not.toContain("anna@example.com");
  });

  it("C06 leaves an existing AI assistants channel group alone", async () => {
    const before = calls.length;
    const auth = new GoogleAuth(parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON)!, fakeFetch);
    const res = await ensureAiChannelGroup(auth, "999");
    expect(res).toEqual({ created: false, name: "properties/999/channelGroups/2" });
    expect(calls.slice(before).filter((c) => c.method === "POST" && !c.url.includes("oauth2"))).toHaveLength(
      0,
    );
  });
});
