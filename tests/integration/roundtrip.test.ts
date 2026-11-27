// P0 acceptance: a job requested by a user goes queue to worker to agent_events, and the user
// receives the card moving through queued, working and done over Supabase Realtime.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { processRecord, readOne } from "../../apps/worker/src/runtime/consumer";
import { admin, makeTenant, type TestTenant } from "./helpers";

let A: TestTenant;
let other: TestTenant;
let channel: RealtimeChannel;
const received: { agent: string; kind: string; message_plain: string; payload: Record<string, unknown> }[] =
  [];
const statusSeen: { agent: string; state: string }[] = [];

async function drainScanQueue(runId: string) {
  // Other tests may leave messages; process until our run is finished.
  for (let i = 0; i < 20; i++) {
    const rec = await readOne("scan");
    if (!rec) break;
    await processRecord("scan", rec);
    const { data } = await admin().from("agent_runs").select("status").eq("id", runId).single();
    if (data?.status === "succeeded" || data?.status === "failed") return data.status;
  }
  const { data } = await admin().from("agent_runs").select("status").eq("id", runId).single();
  return data?.status;
}

beforeAll(async () => {
  A = await makeTenant("floor");
  other = await makeTenant("spy");
  const subscribed = Promise.withResolvers<void>();
  channel = A.client
    .channel(`floor:${A.siteId}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "agent_events", filter: `site_id=eq.${A.siteId}` },
      (p) => received.push(p.new as (typeof received)[number]),
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "agent_status", filter: `site_id=eq.${A.siteId}` },
      (p) => statusSeen.push(p.new as (typeof statusSeen)[number]),
    )
    .subscribe((s) => {
      if (s === "SUBSCRIBED") subscribed.resolve();
      if (s === "CHANNEL_ERROR" || s === "TIMED_OUT") subscribed.reject(new Error(s));
    });
  await subscribed.promise;

  // SUBSCRIBED fires before the server starts streaming changes. Insert probe events until one
  // arrives so the test starts from a channel that is really live (real server, no clock to fake).
  for (let i = 0; i < 40 && !received.some((e) => e.payload?.probe); i++) {
    await admin()
      .from("agent_events")
      .insert({
        site_id: A.siteId,
        agent: "Sentinel",
        kind: "metric",
        message_plain: "probe",
        payload: { probe: true },
      });
    await new Promise((r) => setTimeout(r, 250));
  }
  if (!received.some((e) => e.payload?.probe)) throw new Error("Realtime never delivered the probe event");
});

afterAll(async () => {
  await A.client.removeChannel(channel);
});

describe("queue to worker to Realtime round trip", () => {
  it("new sites start with 22 idle agent cards", async () => {
    const { data } = await A.client.from("agent_status").select("agent, state").eq("site_id", A.siteId);
    expect(data).toHaveLength(22);
    expect(new Set(data!.map((d) => d.state))).toEqual(new Set(["idle"]));
  });

  it("a test job moves the Conductor card through queued, working and done live", async () => {
    const { data: runId, error } = await A.client.rpc("request_job", {
      _site: A.siteId,
      _job_type: "demo",
      _input: {},
    });
    expect(error).toBeNull();

    // Idempotency: same key returns the same run.
    const key = `idem-${Date.now()}`;
    const r1 = await A.client.rpc("request_job", {
      _site: A.siteId,
      _job_type: "demo",
      _idempotency_key: key,
    });
    const r2 = await A.client.rpc("request_job", {
      _site: A.siteId,
      _job_type: "demo",
      _idempotency_key: key,
    });
    expect(r1.data).toBe(r2.data);

    expect(await drainScanQueue(runId as string)).toBe("succeeded");
    await drainScanQueue(r1.data as string);

    // Real delay on purpose: delivery comes from the live Realtime server, so there is no local clock to fake.
    // Poll for the "done" event instead of sleeping a fixed time.
    for (
      let i = 0;
      i < 40 && !received.some((e) => e.agent === "Conductor" && e.payload?.phase === "done");
      i++
    ) {
      await new Promise((r) => setTimeout(r, 250));
    }

    const conductor = received.filter((e) => e.agent === "Conductor" && e.kind === "status");
    const phases = conductor.map((e) => (e.payload?.phase as string) ?? "");
    expect(phases).toContain("queued");
    expect(phases).toContain("done");
    expect(statusSeen.some((s) => s.agent === "Conductor" && s.state === "working")).toBe(true);
    expect(statusSeen.some((s) => s.agent === "Scout" && s.state === "working")).toBe(true);
    expect(received.some((e) => (e.payload?.handoff as { to?: string } | undefined)?.to === "Scout")).toBe(
      true,
    );

    const { data: final } = await A.client
      .from("agent_status")
      .select("state")
      .eq("site_id", A.siteId)
      .eq("agent", "Conductor")
      .single();
    expect(final?.state).toBe("idle");
    const { data: run } = await A.client
      .from("agent_runs")
      .select("status")
      .eq("id", runId as string)
      .single();
    expect(run?.status).toBe("succeeded");
  });

  it("another org sees none of these events", async () => {
    const { data } = await other.client.from("agent_events").select("id").eq("site_id", A.siteId);
    expect(data ?? []).toHaveLength(0);
  });

  it("the kill switch blocks new jobs and cancels queued ones", async () => {
    const { data: runId } = await A.client.rpc("request_job", { _site: A.siteId, _job_type: "demo" });
    const { error } = await A.client.rpc("set_kill_switch", { _site: A.siteId, _on: true, _reason: "test" });
    expect(error).toBeNull();
    const blocked = await A.client.rpc("request_job", { _site: A.siteId, _job_type: "demo" });
    expect(blocked.error?.message).toMatch(/kill switch/);
    const { data: run } = await A.client
      .from("agent_runs")
      .select("status")
      .eq("id", runId as string)
      .single();
    expect(run?.status).toBe("cancelled");
    // The worker drops the queued message without running it.
    await drainScanQueue(runId as string);
    const { data: after } = await A.client
      .from("agent_runs")
      .select("status")
      .eq("id", runId as string)
      .single();
    expect(after?.status).toBe("cancelled");
    await A.client.rpc("set_kill_switch", { _site: A.siteId, _on: false });
  });
});
