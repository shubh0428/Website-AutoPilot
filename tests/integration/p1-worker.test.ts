// P1 acceptance: a free scan and a full scan of the local fixture site, run through the real queue and
// worker against the LOCAL Supabase stack. Private paths are never requested.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { FreeScanResult } from "@autopilot/core";
import { scanChannel } from "@autopilot/core";
import { processRecord, readOne } from "../../apps/worker/src/runtime/consumer";
import { startFixtureSite, type FixtureSite } from "../../scripts/fixture-site";
import { admin, anon, makeTenant, type TestTenant } from "./helpers";

let site: FixtureSite;

const hitPaths = () => site.hits.map((h) => h.slice(h.lastIndexOf("|") + 1));

/** Processes scan queue messages (ours and any leftovers) until `done()` says ours has finished. */
async function drainScanQueue(done: () => Promise<boolean>) {
  for (let i = 0; i < 30 && !(await done()); i++) {
    const rec = await readOne("scan");
    if (!rec) return; // nothing left to run; the caller asserts on the outcome
    await processRecord("scan", rec);
  }
}

beforeAll(async () => {
  site = await startFixtureSite(4601);
});

afterAll(async () => {
  const closed = Promise.withResolvers<void>();
  site.server.close(() => closed.resolve());
  await closed.promise;
});

describe("P1 free scan", () => {
  it(
    "scans the fixture site, finds the known problems and never opens /admin",
    { timeout: 240_000 },
    async () => {
      const a = admin();
      const { data: scan, error } = await a
        .from("free_scans")
        .insert({ url: `${site.origin}/`, ip_hash: `test-${Date.now()}` })
        .select("id")
        .single();
      expect(error).toBeNull();
      const scanId = scan!.id as string;

      // Anonymous visitors follow the scan over Realtime Broadcast.
      const events: { event: string; payload: Record<string, unknown> }[] = [];
      const doneEvent = Promise.withResolvers<Record<string, unknown>>();
      const watcher = anon();
      const subscribed = Promise.withResolvers<void>();
      const channel: RealtimeChannel = watcher
        .channel(scanChannel(scanId))
        .on("broadcast", { event: "*" }, (m) => {
          events.push({ event: m.event, payload: m.payload });
          if (m.event === "done") doneEvent.resolve(m.payload);
        })
        .subscribe((s) => {
          if (s === "SUBSCRIBED") subscribed.resolve();
          if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") subscribed.reject(new Error(s));
        });
      await subscribed.promise;

      const { error: qErr } = await a.rpc("enqueue_job", {
        _queue: "scan",
        _message: {
          site_id: null,
          job_type: "free_scan",
          input: { scan_id: scanId, url: `${site.origin}/` },
          idempotency_key: scanId,
          requested_by: null,
        },
        _delay: 0,
      });
      expect(qErr).toBeNull();

      const started = Date.now();
      await drainScanQueue(async () => {
        const { data } = await a.from("free_scans").select("status").eq("id", scanId).single();
        return data?.status === "succeeded" || data?.status === "failed";
      });
      const durationMs = Date.now() - started;
      console.info(`free scan of the fixture site took ${durationMs} ms`);

      const { data: row } = await a.from("free_scans").select("status, result").eq("id", scanId).single();
      expect(row?.status).toBe("succeeded");
      const result = row!.result as FreeScanResult;
      expect(result.pagesScanned).toBeGreaterThanOrEqual(5);
      expect(typeof result.scores.botReadability).toBe("number");
      expect(result.ai.status).toBe("not_run");
      const ruleIds = new Set(result.issues.map((i) => i.ruleId));
      expect(ruleIds.has("R002")).toBe(true); // soft 404
      expect(ruleIds.has("R006") || ruleIds.has("R031")).toBe(true); // /admin/login in the sitemap
      expect(ruleIds.has("R001")).toBe(true); // /services renders its text with JavaScript only
      expect(ruleIds.has("R003")).toBe(true); // /old-page is a 404
      expect(ruleIds.has("R025")).toBe(true); // Lorem ipsum
      expect(result.topIssues.length).toBeLessThanOrEqual(5);
      expect(result.botView.length).toBeGreaterThan(0);
      expect(hitPaths().filter((p) => p.startsWith("/admin"))).toEqual([]);
      expect(durationMs).toBeLessThan(180_000);

      // Realtime delivery is asynchronous: await the "done" broadcast itself.
      expect((await doneEvent.promise).status).toBe("succeeded");
      expect(events.some((e) => e.event === "agent" && e.payload.agent === "Scout")).toBe(true);
      await watcher.removeChannel(channel);
    },
  );
});

describe("P1 full scan", () => {
  let T: TestTenant;

  beforeAll(async () => {
    T = await makeTenant("p1full");
    const { error } = await admin()
      .from("sites")
      .update({ url: `${site.origin}/`, domain: "localhost", name: "Fixture site" })
      .eq("id", T.siteId);
    if (error) throw error;
  });

  it("persists the crawl, pages, issues, scores and agent events", { timeout: 300_000 }, async () => {
    const a = admin();
    const { data: runId, error } = await T.client.rpc("request_job", {
      _site: T.siteId,
      _job_type: "full_scan",
      _input: { maxPages: 25 },
    });
    expect(error).toBeNull();

    await drainScanQueue(async () => {
      const { data } = await a
        .from("agent_runs")
        .select("status")
        .eq("id", runId as string)
        .single();
      return ["succeeded", "failed", "cancelled"].includes(String(data?.status));
    });
    const { data: run } = await a
      .from("agent_runs")
      .select("status, error_plain, output")
      .eq("id", runId as string)
      .single();
    expect(run?.error_plain ?? null).toBeNull();
    expect(run?.status).toBe("succeeded");

    const { data: crawls } = await a.from("crawls").select("status, kind, stats").eq("site_id", T.siteId);
    expect(crawls?.some((c) => c.status === "succeeded" && c.kind === "full")).toBe(true);

    const { data: pages } = await a.from("pages").select("url, status_code").eq("site_id", T.siteId);
    expect(pages!.length).toBeGreaterThanOrEqual(5);
    expect(pages!.some((p) => String(p.url).includes("/admin"))).toBe(false);

    const { count: snapshots } = await a
      .from("page_snapshots")
      .select("id", { count: "exact", head: true })
      .eq("site_id", T.siteId);
    expect(snapshots ?? 0).toBeGreaterThan(pages!.length);

    const { data: issues } = await a
      .from("issues")
      .select("rule_id, fingerprint, status, owner_agent")
      .eq("site_id", T.siteId);
    expect(issues!.length).toBeGreaterThan(0);
    expect(
      issues!.every((i) => typeof i.fingerprint === "string" && i.fingerprint.startsWith(i.rule_id)),
    ).toBe(true);
    expect(issues!.every((i) => i.status === "open")).toBe(true);

    const { data: scores } = await a
      .from("scores_daily")
      .select("is_baseline, bot_readability, site_health")
      .eq("site_id", T.siteId);
    expect(scores).toHaveLength(1);
    expect(scores![0]!.is_baseline).toBe(true);
    expect(scores![0]!.site_health).not.toBeNull();

    const { data: events } = await a
      .from("agent_events")
      .select("agent, kind")
      .eq("site_id", T.siteId)
      .eq("kind", "status");
    const agents = new Set(events!.map((ev) => ev.agent));
    for (const name of ["Scout", "Lens", "Doctor"]) expect(agents.has(name)).toBe(true);

    expect(hitPaths().filter((p) => p.startsWith("/admin"))).toEqual([]);
  });
});
