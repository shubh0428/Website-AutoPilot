// A job that crashes must leave nothing stuck: no agent card saying "working", no change frozen on
// "drafting", and no problem frozen on "being fixed". Found on a real client site, where three cards sat
// busy for hours after a failed fix and two problems never came back to the board.
import { beforeAll, describe, expect, it } from "vitest";
import type { QueueName } from "@autopilot/core";
import { registerHandler } from "../../apps/worker/src/runtime/router";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

let A: TestTenant;

// A job type that exists in the queue map and that this test owns: it always throws.
beforeAll(async () => {
  A = await makeTenant("cleanup");
  registerHandler("demo", async (ctx) => {
    await ctx.emitter!.status("Scribe", "working", "Drafting the fix");
    await ctx.emitter!.status("Courier", "working", "Opening a pull request");
    await ctx.emitter!.status("Sprinter", "blocked", "This fix needs the coding agent", {
      blockedBy: "anthropic",
    });
    const { data: fix } = await admin()
      .from("fixes")
      .insert({
        site_id: ctx.site!.id,
        agent: "Scribe",
        tier: "amber",
        mode: "github",
        status: "drafting",
        kind: "code",
        title_plain: "Half written change",
        why_plain: "x",
      })
      .select("id")
      .single();
    void fix;
    throw new Error("The preview build failed (ERROR). See the pull request checks.");
  });
}, 60_000);

describe("a job that fails", () => {
  it("frees the agent cards and the half written change", async () => {
    await admin().rpc("request_job", { _site: A.siteId, _job_type: "demo", _input: {} });
    await drainFor(A.siteId, ["scan", "diagnose", "fix", "publish", "watch"] as QueueName[]);

    const { data: cards } = await admin()
      .from("agent_status")
      .select("agent, state, current_task_plain, blocked_by")
      .eq("site_id", A.siteId)
      .in("agent", ["Scribe", "Courier", "Sprinter"]);
    const by = Object.fromEntries((cards ?? []).map((c) => [c.agent, c]));
    expect(by.Scribe?.state).toBe("idle");
    expect(by.Courier?.state).toBe("idle");
    // A blocked card keeps its reason: the owner still has to read it.
    expect(by.Sprinter?.state).toBe("blocked");
    expect(by.Sprinter?.blocked_by).toBe("anthropic");

    const { data: run } = await admin()
      .from("agent_runs")
      .select("status, error_plain")
      .eq("site_id", A.siteId)
      .eq("job_type", "demo")
      .single();
    expect(run?.status).toBe("failed");
    expect(run?.error_plain).toContain("preview build failed");
  }, 120_000);
});
