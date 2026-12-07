// Every job must leave a run row carrying its cost and its site. Jobs queued straight onto the queue,
// by a script or an operator, used to carry no run id, and the worker only ever updated a row that
// already existed. So those jobs ran, spent real money on model calls, and left nothing behind: the
// spend was invisible and the daily budget gate under counted it. Found on a live client site.
import { beforeAll, describe, expect, it } from "vitest";
import type { QueueName } from "@autopilot/core";
import { registerHandler } from "../../apps/worker/src/runtime/router";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

const QUEUES = ["scan", "diagnose", "fix", "publish", "watch"] as QueueName[];
const SPENT = 0.0425;

let A: TestTenant;

beforeAll(async () => {
  A = await makeTenant("cost");
  // Stands in for any job that calls a model: it reports spend through the meter the same way.
  registerHandler("demo", async (ctx) => {
    ctx.meter.add({ text: "", model: "test", tokensIn: 1200, tokensOut: 340, costUsd: SPENT });
    return { ok: true };
  });
}, 60_000);

/** Puts a job straight on the queue the way a script does: no run id in the message. */
async function queueRaw(jobType: string, key: string) {
  const { error } = await admin().rpc("enqueue_job", {
    _queue: "fix",
    _message: {
      site_id: A.siteId,
      job_type: jobType,
      input: {},
      idempotency_key: key,
      requested_by: null,
    },
    _delay: 0,
  });
  if (error) throw new Error(error.message);
}

describe("a job queued without a run id", () => {
  it("still records its cost against its own site", async () => {
    const before = await admin()
      .from("agent_runs")
      .select("id", { count: "exact", head: true })
      .eq("site_id", A.siteId);

    await queueRaw("demo", `raw-${Date.now()}`);
    await drainFor(A.siteId, QUEUES);

    const { data: runs, count } = await admin()
      .from("agent_runs")
      .select("site_id, job_type, status, cost_usd, tokens_in, tokens_out", { count: "exact" })
      .eq("site_id", A.siteId)
      .eq("job_type", "demo");

    expect(count).toBe((before.count ?? 0) + 1);
    const run = runs?.[0];
    expect(run?.status).toBe("succeeded");
    expect(Number(run?.cost_usd)).toBeCloseTo(SPENT, 6);
    expect(run?.tokens_in).toBe(1200);
    expect(run?.tokens_out).toBe(340);
    // The site matters: a cost on the wrong site would skew that client's budget.
    expect(run?.site_id).toBe(A.siteId);
  }, 180_000);

  it("counts towards the daily spend the budget gate reads", async () => {
    const since = new Date();
    since.setUTCHours(0, 0, 0, 0);
    const { data } = await admin()
      .from("agent_runs")
      .select("cost_usd")
      .eq("site_id", A.siteId)
      .gte("created_at", since.toISOString());
    const spentToday = (data ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
    expect(spentToday).toBeGreaterThanOrEqual(SPENT);
  }, 60_000);
});
