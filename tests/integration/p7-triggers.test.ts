// P7 triggers on the local stack: T03 (database webhook), T08 (speed regression), T10 (competitor pages),
// T11 (platform update), T13 (uptime and rollback), T14 (weekly report) and C05 (bot log watcher), plus the
// CRM webhook (C07 lead sources, C09 closed deals). Every external site is a local HTTP server.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer as createHttpServer, type RequestListener, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { QueueName } from "@autopilot/core";
import { processRecord, readOne } from "../../apps/worker/src/runtime/consumer";
import { certDaysLeft } from "../../apps/worker/src/graphs/triggers/uptime";
import {
  handleCrmWebhook,
  handleDatabaseWebhook,
  handleVercelLogs,
  newWebhookToken,
  signVercel,
} from "../../apps/web/lib/webhooks";
import { admin, drainFor, makeTenant, sql, type TestTenant } from "./helpers";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const servers: Server[] = [];

async function serve(handler: RequestListener): Promise<{ origin: string; server: Server }> {
  const server = createHttpServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  servers.push(server);
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

async function pointSiteAt(siteId: string, origin: string) {
  await admin()
    .from("sites")
    .update({ url: `${origin}/`, domain: new URL(origin).host })
    .eq("id", siteId);
}

async function queue(siteId: string, jobType: string, input: Record<string, unknown> = {}) {
  const { data, error } = await admin().rpc("request_job", {
    _site: siteId,
    _job_type: jobType,
    _input: input,
    _idempotency_key: `${jobType}-${Math.random()}`,
  });
  expect(error).toBeNull();
  return data as string;
}

async function runOutput(runId: string) {
  const { data } = await admin()
    .from("agent_runs")
    .select("status, output, error_plain")
    .eq("id", runId)
    .single();
  expect(data!.status, data!.error_plain ?? "").toBe("succeeded");
  return data!.output as Record<string, unknown>;
}

/** Runs exactly one job of a type for a site (leaves the jobs it queues alone). */
async function runOne(siteId: string, q: QueueName, jobType: string) {
  for (let i = 0; i < 100; i++) {
    const rec = await readOne(q);
    if (!rec) {
      await new Promise((r) => setTimeout(r, 300));
      continue;
    }
    const m = rec.message as { site_id?: string; job_type?: string };
    if (m.site_id === siteId && m.job_type === jobType) return processRecord(q, rec);
    await admin().rpc("retry_job_later", { _queue: q, _msg_id: rec.msg_id, _delay_seconds: 1 });
  }
  throw new Error(`no ${jobType} job for the site`);
}

/** Removes this site's queued messages that the test checks but must not run. */
async function purge(siteId: string, q: QueueName) {
  await sql(`select pgmq.delete('${q}', msg_id) from pgmq.q_${q} where message->>'site_id' = $1`, [siteId]);
}

async function lastEvent(siteId: string, agent: string) {
  const { data } = await admin()
    .from("agent_events")
    .select("kind, message_plain, payload")
    .eq("site_id", siteId)
    .eq("agent", agent)
    .order("created_at", { ascending: false })
    .limit(1);
  return data?.[0];
}

const post = (url: string, body: string, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", body, headers: { "content-type": "application/json", ...headers } });

afterAll(async () => {
  for (const s of servers) s.close();
});

describe("T03 new row in the client's database", () => {
  it("writes the event and queues the architect job; bad tokens are refused", async () => {
    const T = await makeTenant("t03");
    const { token, sha256 } = newWebhookToken();
    await admin()
      .from("connections")
      .insert({
        site_id: T.siteId,
        type: "database",
        status: "connected",
        meta: { webhook_token_sha256: sha256 },
      });
    const url = (t: string) => `http://localhost/api/webhooks/database?site=${T.siteId}&token=${t}`;
    const body = JSON.stringify({ table: "projects", row_key: "42" });

    expect((await handleDatabaseWebhook(admin(), post(url("wrong"), body))).status).toBe(401);
    const res = await handleDatabaseWebhook(admin(), post(url(token), body));
    expect(res.status).toBe(202);
    const again = await handleDatabaseWebhook(admin(), post(url(token), body));
    expect(again.status).toBe(200);

    const { data: ev } = await admin()
      .from("events")
      .select("source, type, payload, processed")
      .eq("site_id", T.siteId)
      .eq("type", "row_added");
    expect(ev).toHaveLength(1);
    expect(ev![0]).toMatchObject({
      source: "database",
      payload: { table: "projects", key: "42" },
      processed: true,
    });
    const { data: runs } = await admin()
      .from("agent_runs")
      .select("job_type, input, status")
      .eq("site_id", T.siteId)
      .eq("job_type", "architect");
    expect(runs).toHaveLength(1);
    expect(runs![0]!.input).toMatchObject({ entity: { table: "projects", key: "42" }, trigger: "T03" });
    await purge(T.siteId, "fix");
  });
});

describe("CRM webhook", () => {
  it("keeps only where a lead came from and queues a review request from a hashed contact", async () => {
    const T = await makeTenant("crm");
    const { token, sha256 } = newWebhookToken();
    await admin()
      .from("connections")
      .insert({
        site_id: T.siteId,
        type: "crm",
        status: "connected",
        meta: { webhook_token_sha256: sha256 },
      });
    const url = `http://localhost/api/webhooks/crm?site=${T.siteId}&token=${token}`;
    const lead = {
      type: "lead",
      id: "lead-1",
      name: "Jane Buyer",
      email: "jane.buyer@example.com",
      phone: "+45 1234 5678",
      landing_page: "https://site.example/projects/nyhavn?email=jane.buyer@example.com",
      utm_source: "chatgpt.com",
      utm_medium: "referral",
    };
    expect((await handleCrmWebhook(admin(), post(url, JSON.stringify(lead)))).status).toBe(202);
    const { data: la } = await admin().from("lead_attribution").select("*").eq("site_id", T.siteId);
    expect(la).toHaveLength(1);
    expect(la![0]).toMatchObject({
      landing_page: "/projects/nyhavn",
      channel: "referral",
      source: "chatgpt.com",
    });
    const { data: ev } = await admin().from("events").select("*").eq("site_id", T.siteId);
    const stored = JSON.stringify([la, ev]);
    expect(stored).not.toContain("jane");
    expect(stored).not.toContain("5678");

    const deal = { type: "deal_closed", id: "deal-9", email: "Jane.Buyer@Example.com" };
    expect((await handleCrmWebhook(admin(), post(url, JSON.stringify(deal)))).status).toBe(202);
    const { data: runs } = await admin()
      .from("agent_runs")
      .select("input")
      .eq("site_id", T.siteId)
      .eq("job_type", "herald");
    expect(runs![0]!.input).toMatchObject({
      deal_closed: {
        contact_hash: sha("jane.buyer@example.com"),
        contact_label: "J***@Example.com",
        channel: "email",
      },
    });
    expect(JSON.stringify(runs)).not.toContain("Buyer@");
    await purge(T.siteId, "oracle");
  });
});

describe("T08 speed regression", () => {
  it("flags a home page that got much slower than its 7 day median", async () => {
    const T = await makeTenant("t08");
    const slow = `<!doctype html><html><head><title>Studio</title><script>const t = Date.now(); while (Date.now() - t < 3200) {}</script></head><body><h1>Interior design in Copenhagen</h1><p>${"Calm rooms built around light. ".repeat(40)}</p></body></html>`;
    const { origin } = await serve((_req, res) =>
      res.writeHead(200, { "content-type": "text/html" }).end(slow),
    );
    await pointSiteAt(T.siteId, origin);
    await admin()
      .from("scores_daily")
      .insert([1, 2, 3, 4, 5, 6, 7].map((d) => ({ site_id: T.siteId, date: day(-d), lcp_ms: 900 + d * 20 })));

    const run = await queue(T.siteId, "uptime", { lab: true });
    await drainFor(T.siteId, ["watch"]);
    const out = await runOutput(run);
    expect(out.regressed).toBe(true);
    expect(out.medianLcpMs).toBe(980);
    expect(Number(out.lcpMs)).toBeGreaterThan(2500);

    const { data: issue } = await admin()
      .from("issues")
      .select("rule_id, owner_agent, evidence, status")
      .eq("site_id", T.siteId)
      .eq("rule_id", "R030")
      .single();
    expect(issue).toMatchObject({
      owner_agent: "Sprinter",
      status: "open",
      evidence: { trigger: "T08", verified: false },
    });
    const { data: ev } = await admin()
      .from("events")
      .select("type")
      .eq("site_id", T.siteId)
      .eq("type", "speed_regression");
    expect(ev).toHaveLength(1);
    const { data: today } = await admin()
      .from("scores_daily")
      .select("lcp_ms")
      .eq("site_id", T.siteId)
      .eq("date", day(0))
      .single();
    expect(today!.lcp_ms).toBe(out.lcpMs);
  }, 120_000);
});

describe("T10 competitor publishes a new page", () => {
  it("records a baseline first, then turns each new URL into an event and a content idea", async () => {
    const T = await makeTenant("t10");
    const pages = ["/", "/projects/a", "/projects/b"];
    let origin = "";
    const { origin: o } = await serve((req, res) => {
      const u = req.url ?? "/";
      const xml = (inner: string) => res.writeHead(200, { "content-type": "application/xml" }).end(inner);
      if (u === "/robots.txt")
        return res.writeHead(200).end(`User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap_index.xml\n`);
      if (u === "/sitemap_index.xml")
        return xml(
          `<sitemapindex><sitemap><loc>${origin}/sitemap-pages.xml</loc></sitemap><sitemap><loc>${origin}/sitemap-blog.xml</loc></sitemap></sitemapindex>`,
        );
      if (u === "/sitemap-pages.xml")
        return xml(`<urlset>${pages.map((p) => `<url><loc>${origin}${p}</loc></url>`).join("")}</urlset>`);
      if (u === "/sitemap-blog.xml") return xml(`<urlset><url><loc>${origin}/blog/one</loc></url></urlset>`);
      if (u === "/guides/kitchen-costs")
        return res
          .writeHead(200, { "content-type": "text/html" })
          .end(
            "<html><head><title>Kitchen renovation costs in Copenhagen</title></head><body>Guide</body></html>",
          );
      res.writeHead(404).end("not found");
    });
    origin = o;
    const domain = new URL(origin).host;
    await admin().from("competitors").insert({ site_id: T.siteId, name: "Rival Studio", domain });

    const first = await queue(T.siteId, "rival_watch");
    await drainFor(T.siteId, ["oracle"]);
    expect((await runOutput(first)).ideas).toBe(0);
    const { count: base } = await admin()
      .from("competitor_pages")
      .select("id", { count: "exact", head: true })
      .eq("site_id", T.siteId);
    expect(base).toBe(4);

    pages.push("/guides/kitchen-costs");
    const second = await queue(T.siteId, "rival_watch");
    await drainFor(T.siteId, ["oracle"]);
    expect((await runOutput(second)).ideas).toBe(1);
    const { data: ideas } = await admin()
      .from("content_calendar")
      .select("topic, status")
      .eq("site_id", T.siteId);
    expect(ideas).toHaveLength(1);
    expect(ideas![0]!.topic).toMatch(
      /^Competitor published: Kitchen renovation costs in Copenhagen\. Brief: /,
    );
    const { data: ev } = await admin()
      .from("events")
      .select("source, payload")
      .eq("site_id", T.siteId)
      .eq("type", "competitor_page");
    expect(ev).toHaveLength(1);
    expect(ev![0]!.payload).toMatchObject({ url: `${origin}/guides/kitchen-costs` });
    expect((await lastEvent(T.siteId, "Rival"))?.message_plain).toMatch(/Found 1 new competitor page/);
  }, 60_000);
});

describe("T11 platform update", () => {
  it("records the change and queues a re-check of the site", async () => {
    const T = await makeTenant("t11");
    let text = "Googlebot crawls with these user agents.";
    const { origin } = await serve((_req, res) =>
      res
        .writeHead(200, { "content-type": "text/html" })
        .end(`<html><body><script>var x = ${Date.now()}</script><p>${text}</p></body></html>`),
    );
    const { data: row } = await admin()
      .from("platform_watch")
      .insert({ url: `${origin}/crawlers`, label: "Test crawler docs" })
      .select("id")
      .single();
    try {
      await admin().from("sites").update({ autopilot_enabled: true }).eq("id", T.siteId);
      const input = { global: true, watch_ids: [row!.id], only_sites: [T.siteId] };
      const first = await queue(T.siteId, "platform_watch", input);
      await drainFor(T.siteId, ["oracle"]);
      expect((await runOutput(first)).changed).toEqual([]);

      // Same text, new script: not a change.
      const same = await queue(T.siteId, "platform_watch", input);
      await drainFor(T.siteId, ["oracle"]);
      expect((await runOutput(same)).changed).toEqual([]);

      text = "Googlebot and Google-Extended crawl with these user agents.";
      const second = await queue(T.siteId, "platform_watch", input);
      await drainFor(T.siteId, ["oracle"]);
      const out = await runOutput(second);
      expect(out.changed).toEqual(["Test crawler docs"]);
      expect(out.rechecks).toBe(1);

      const { data: pw } = await admin()
        .from("platform_watch")
        .select("changed_at, content_hash")
        .eq("id", row!.id)
        .single();
      expect(pw!.changed_at).not.toBeNull();
      const { data: ev } = await admin()
        .from("events")
        .select("source, payload")
        .eq("type", "platform_changed")
        .eq("payload->>url", `${origin}/crawlers`);
      expect(ev).toHaveLength(1);
      expect(ev![0]!.source).toBe("platform_watch");
      const { data: scans } = await admin()
        .from("agent_runs")
        .select("input")
        .eq("site_id", T.siteId)
        .eq("job_type", "full_scan");
      expect(scans).toHaveLength(1);
      expect(scans![0]!.input).toMatchObject({ reason: "platform_update", trigger: "T11" });
      expect((await lastEvent(T.siteId, "Strategist"))?.message_plain).toMatch(/changed/);
    } finally {
      await admin().from("sites").update({ autopilot_enabled: false }).eq("id", T.siteId);
      await admin().from("platform_watch").delete().eq("id", row!.id);
      await purge(T.siteId, "scan");
    }
  }, 60_000);
});

describe("T13 uptime", () => {
  it("alerts after 2 failed checks and rolls back the change that went live just before", async () => {
    const T = await makeTenant("t13");
    const { origin, server } = await serve((_req, res) =>
      res.writeHead(200, { "content-type": "text/html" }).end("<html><body>ok</body></html>"),
    );
    await pointSiteAt(T.siteId, origin);
    // The daily lab run is covered by the T08 test; mark it as queued today so it stays out of this one.
    await admin()
      .from("events")
      .insert({
        site_id: T.siteId,
        source: "uptime",
        type: "lab_run_queued",
        dedupe_key: `t08-lab:${T.siteId}:${day(0)}`,
      });

    const up = await queue(T.siteId, "uptime");
    await drainFor(T.siteId, ["watch"]);
    expect(await runOutput(up)).toMatchObject({ ok: true, status: 200 });

    const { data: fix } = await admin()
      .from("fixes")
      .insert({
        site_id: T.siteId,
        agent: "Lantern",
        tier: "amber",
        mode: "github",
        status: "live",
        title_plain: "Add one main heading",
        live_ref: "{}",
        live_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    await admin().from("deploys").insert({
      site_id: T.siteId,
      fix_id: fix!.id,
      provider: "vercel_mock",
      deployment_id: "dpl_x",
      state: "READY",
    });

    await new Promise<void>((r) => server.close(() => r()));
    const down1 = await queue(T.siteId, "uptime");
    await drainFor(T.siteId, ["watch"]);
    expect(await runOutput(down1)).toMatchObject({ ok: false });
    const { count: early } = await admin()
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("site_id", T.siteId)
      .eq("type", "site_down");
    expect(early).toBe(0);

    const down2 = await queue(T.siteId, "uptime");
    await drainFor(T.siteId, ["watch"]);
    const out = await runOutput(down2);
    expect(out).toMatchObject({ ok: false, down: true });
    expect(out.rollback_run).toBeTruthy();

    const { data: checks } = await admin()
      .from("uptime_checks")
      .select("ok")
      .eq("site_id", T.siteId)
      .order("created_at");
    expect(checks!.map((c) => c.ok)).toEqual([true, false, false]);
    const { data: ev } = await admin()
      .from("events")
      .select("source, type")
      .eq("site_id", T.siteId)
      .eq("type", "site_down");
    expect(ev).toHaveLength(1);
    const { data: alerts } = await admin()
      .from("agent_events")
      .select("kind, message_plain")
      .eq("site_id", T.siteId)
      .eq("agent", "Sentinel")
      .eq("kind", "error");
    expect(alerts![0]!.message_plain).toMatch(/Your site is down/);
    const { data: rb } = await admin()
      .from("agent_runs")
      .select("input")
      .eq("id", out.rollback_run as string)
      .single();
    expect(rb!.input).toEqual({ fix_id: fix!.id, reason: "Site went down after this change" });

    // A third failure in the same outage does not alert again.
    const down3 = await queue(T.siteId, "uptime");
    await drainFor(T.siteId, ["watch"]);
    expect((await runOutput(down3)).rollback_run).toBeUndefined();
    await purge(T.siteId, "publish");
  }, 60_000);

  it("reads the days left on a TLS certificate", async () => {
    const dir = mkdtempSync(join(tmpdir(), "t13-cert-"));
    try {
      execFileSync(
        "openssl",
        [
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-keyout",
          join(dir, "k.pem"),
          "-out",
          join(dir, "c.pem"),
          "-days",
          "10",
          "-subj",
          "/CN=localhost",
        ],
        { stdio: "ignore" },
      );
    } catch {
      return; // openssl is not installed on this machine
    }
    const server = createHttpsServer(
      { key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) },
      (_q, r) => r.end("ok"),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    try {
      const days = await certDaysLeft("127.0.0.1", (server.address() as AddressInfo).port);
      expect(days).toBeGreaterThanOrEqual(9);
      expect(days).toBeLessThanOrEqual(10);
    } finally {
      server.close();
    }
  });
});

describe("T14 weekly report", () => {
  let T: TestTenant;
  beforeAll(async () => {
    T = await makeTenant("t14");
  });

  it("composes the week, stores it and drafts a masked email per approver", async () => {
    const a = admin();
    const seeded = await a.from("scores_daily").insert([
      {
        site_id: T.siteId,
        date: day(-30),
        is_baseline: true,
        site_health: 40,
        bot_readability: 30,
        lcp_ms: 4000,
      },
      {
        site_id: T.siteId,
        date: day(-7),
        is_baseline: false,
        site_health: 55,
        bot_readability: 60,
        lcp_ms: 3000,
      },
      {
        site_id: T.siteId,
        date: day(0),
        is_baseline: false,
        site_health: 70,
        bot_readability: 80,
        lcp_ms: 2000,
        ai_sov: 12.5,
      },
    ]);
    expect(seeded.error).toBeNull();
    await a.from("issues").insert([
      {
        site_id: T.siteId,
        rule_id: "R011",
        fingerprint: "t14-a",
        severity: "high",
        title_plain: "Ten pages share the same title",
        owner_agent: "Scribe",
      },
      {
        site_id: T.siteId,
        rule_id: "R014",
        fingerprint: "t14-b",
        severity: "low",
        title_plain: "Four images have no description",
        owner_agent: "Lantern",
      },
    ]);
    const { data: fixes } = await a
      .from("fixes")
      .insert([
        {
          site_id: T.siteId,
          agent: "Marker",
          tier: "amber",
          mode: "github",
          status: "live",
          title_plain: "Add business schema",
          live_at: new Date().toISOString(),
        },
        {
          site_id: T.siteId,
          agent: "Scribe",
          tier: "amber",
          mode: "github",
          status: "awaiting_approval",
          title_plain: "Rewrite titles",
        },
      ])
      .select("id");
    await a.from("approvals").insert({ site_id: T.siteId, fix_id: fixes![1]!.id });
    await a
      .from("rollbacks")
      .insert({ site_id: T.siteId, fix_id: fixes![0]!.id, reason: "Slower page", triggered_by: "sentinel" });

    await queue(T.siteId, "report", { weekly: true });
    expect(await runOne(T.siteId, "report", "report")).toBe("done");

    const { data: report } = await a.from("reports").select("*").eq("site_id", T.siteId).single();
    expect(report!.period_start).toBe(day(-6));
    expect(report!.period_end).toBe(day(0));
    expect(report!.body).toMatchObject({
      issues_found: 2,
      fixes_live: 1,
      rollbacks: 1,
      approvals_waiting: 1,
    });
    expect(report!.body.scores.site_health).toEqual({ now: 70, week_ago: 55, baseline: 40 });
    expect(report!.body.scores.bot_readability).toEqual({ now: 80, week_ago: 60, baseline: 30 });
    expect(report!.body.scores.lcp_ms).toEqual({ now: 2000, week_ago: 3000, baseline: 4000 });
    expect(report!.body.scores.ai_sov).toEqual({ now: 12.5, week_ago: null, baseline: null });
    expect(report!.body.next_actions.map((n: { rule_id: string }) => n.rule_id)).toEqual(["R011", "R014"]);
    expect(report!.summary_plain).toBe(
      "This week: 2 problems found, 1 fix went live, 1 rollback, 1 approval waits for you. Site health is 70 (up 15 from last week).",
    );

    const { data: msgs } = await a.from("messages").select("*").eq("site_id", T.siteId);
    expect(msgs).toHaveLength(1);
    const m = msgs![0]!;
    expect(m).toMatchObject({
      channel: "email",
      purpose: "report",
      status: "draft",
      to_hash: sha(T.email.toLowerCase()),
    });
    expect(m.to_label).toBe(`${T.email.charAt(0)}***@example.com`);
    const local = T.email.split("@")[0]!;
    expect(JSON.stringify([msgs, report])).not.toContain(local);

    const { data: deliver } = await a
      .from("agent_runs")
      .select("input, status")
      .eq("site_id", T.siteId)
      .eq("job_type", "deliver");
    expect(deliver).toEqual([{ input: { message_id: m.id }, status: "queued" }]);
    expect((await lastEvent(T.siteId, "Conductor"))?.message_plain).toMatch(/^Weekly report ready/);
    await purge(T.siteId, "report");
  }, 60_000);
});

describe("C05 bot log watcher", () => {
  it("counts crawler hits from a signed log drain and summarises yesterday on Lens's card", async () => {
    const T = await makeTenant("c05");
    const { token, sha256 } = newWebhookToken();
    await admin()
      .from("connections")
      .insert({
        site_id: T.siteId,
        type: "vercel",
        status: "connected",
        meta: { project_id: `prj_${T.siteId}`, webhook_token_sha256: sha256 },
      });
    const secret = "drain-secret";
    const y = Date.now() - 86_400_000;
    const gpt =
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot";
    const lines = [
      { path: "/projects/a?utm=x", userAgent: gpt, timestamp: y, statusCode: 200 },
      { proxy: { path: "/projects/b", userAgent: [gpt], timestamp: y, statusCode: 200 } },
      { path: "/projects/a", userAgent: gpt, timestamp: y, statusCode: 200 },
      {
        path: "/",
        userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        timestamp: Date.now(),
        statusCode: 200,
      },
      { path: "/", userAgent: "Mozilla/5.0 (Macintosh) Safari/605", timestamp: y, statusCode: 200 },
      { path: "/admin/login", userAgent: gpt, timestamp: y, statusCode: 200 },
    ];
    const body = lines.map((l) => JSON.stringify(l)).join("\n");
    const url = (t: string) => `http://localhost/api/webhooks/vercel-logs?site=${T.siteId}&token=${t}`;

    expect(
      (await handleVercelLogs(admin(), post(url(token), body, { "x-vercel-signature": "bad" }), secret))
        .status,
    ).toBe(401);
    expect(
      (
        await handleVercelLogs(
          admin(),
          post(url("nope"), body, { "x-vercel-signature": signVercel(body, secret) }),
          secret,
        )
      ).status,
    ).toBe(401);
    expect(
      (
        await handleVercelLogs(
          admin(),
          post(url(token), body, { "x-vercel-signature": signVercel(body, secret) }),
          secret,
        )
      ).status,
    ).toBe(202);
    expect(
      (
        await handleVercelLogs(
          admin(),
          post(url(token), body, { "x-vercel-signature": signVercel(body, secret) }),
          secret,
        )
      ).status,
    ).toBe(202);

    const { data: visits } = await admin()
      .from("bot_visits")
      .select("date, bot, path, hits")
      .eq("site_id", T.siteId)
      .order("path");
    const yd = new Date(y).toISOString().slice(0, 10);
    expect(visits).toEqual(
      expect.arrayContaining([
        { date: yd, bot: "GPTBot", path: "/projects/a", hits: 4 },
        { date: yd, bot: "GPTBot", path: "/projects/b", hits: 2 },
        { date: day(0), bot: "Googlebot", path: "/", hits: 2 },
      ]),
    );
    expect(visits).toHaveLength(3);

    const run = await queue(T.siteId, "bot_logs");
    await drainFor(T.siteId, ["watch"]);
    const out = await runOutput(run);
    expect(out.ai_quiet_7_days).toBe(false);
    expect(out.bots).toEqual([{ bot: "GPTBot", pages: 2, hits: 6 }]);
    expect((await lastEvent(T.siteId, "Lens"))?.message_plain).toBe("GPTBot read 2 pages yesterday");
  });

  it("flags when no AI crawler visited in 7 days", async () => {
    const T = await makeTenant("c05q");
    await admin()
      .from("connections")
      .insert({
        site_id: T.siteId,
        type: "vercel",
        status: "connected",
        meta: { project_id: `prj_${T.siteId}`, webhook_token_sha256: newWebhookToken().sha256 },
      });
    await admin()
      .from("bot_visits")
      .insert({ site_id: T.siteId, date: day(-1), bot: "Googlebot", path: "/", hits: 5 });
    const run = await queue(T.siteId, "bot_logs");
    await drainFor(T.siteId, ["watch"]);
    expect((await runOutput(run)).ai_quiet_7_days).toBe(true);
    const { data: ev } = await admin()
      .from("events")
      .select("source")
      .eq("site_id", T.siteId)
      .eq("type", "no_ai_crawlers");
    expect(ev).toEqual([{ source: "logs" }]);
    expect((await lastEvent(T.siteId, "Lens"))?.message_plain).toMatch(/No AI crawler/);
  });
});
