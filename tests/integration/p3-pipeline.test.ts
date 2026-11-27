// P3 acceptance scenario on the local stand in for the test site (mock GitHub + mock Vercel serving
// tests/fixtures/test-site): 5 Green fixes go live through pull requests after the owner approves them
// (strict mode), one deliberately bad change is stopped by the Judge, and one change that slows the page
// after release is rolled back by Sentinel.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { QueueName } from "@autopilot/core";
import { closeMockPlatforms, mockPlatform } from "../../apps/worker/src/ship/platform";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

const PORT = 4710;
let A: TestTenant;
let origin: string;

const drain = (queues: QueueName[]) => drainFor(A.siteId, queues);

async function fixOf(issueId: string) {
  const { data } = await admin()
    .from("fixes")
    .select("*")
    .eq("issue_id", issueId)
    .order("created_at", { ascending: false })
    .limit(1)
    .single();
  return data!;
}

async function runFix(issueId: string, testHook?: string) {
  await admin().rpc("request_job", {
    _site: A.siteId,
    _job_type: "fix",
    _input: { issue_id: issueId, ...(testHook ? { testHook } : {}) },
  });
  await drain(["fix"]);
  return fixOf(issueId);
}

async function approveAndPublish(fixId: string) {
  const { data: approval } = await admin()
    .from("approvals")
    .select("id")
    .eq("fix_id", fixId)
    .eq("status", "pending")
    .single();
  const { error } = await A.client.rpc("decide_approval", { _approval: approval!.id, _decision: "approved" });
  expect(error).toBeNull();
  await drain(["publish", "fix"]);
}

beforeAll(async () => {
  process.env.GITHUB_MOCK = "1";
  process.env.VERCEL_MOCK = "1";
  process.env.MOCK_VERCEL_PORT = String(PORT);
  process.env.WATCH_FIRST_DELAY_S = "0";
  A = await makeTenant("pipeline");
  const platform = await mockPlatform(A.siteId);
  origin = platform.productionUrl;
  await admin()
    .from("sites")
    .update({ url: `${origin}/`, domain: new URL(origin).hostname })
    .eq("id", A.siteId);
  await admin()
    .from("facts")
    .insert([
      { site_id: A.siteId, key: "brand_name", value: "Studio Nord", confirmed: true },
      { site_id: A.siteId, key: "phone", value: "+45 31 22 40 18", confirmed: true },
    ]);
  await admin().rpc("request_job", { _site: A.siteId, _job_type: "full_scan", _input: { maxPages: 20 } });
  await drain(["scan"]);
}, 180_000);

afterAll(async () => {
  await closeMockPlatforms();
});

describe("P3 bug to live pipeline", () => {
  it("5 Green fixes go live end to end through pull requests", async () => {
    const { data: issues } = await admin()
      .from("issues")
      .select("id, rule_id, page_url, status")
      .eq("site_id", A.siteId)
      .eq("status", "open");
    const wanted = ["R015", "R006", "R018", "R014", "R011"];
    const chosen = wanted.map((r) => issues!.find((i) => i.rule_id === r)).filter((i) => i !== undefined);
    expect(chosen.map((i) => i.rule_id)).toEqual(wanted);
    for (const issue of chosen) {
      const fix = await runFix(issue.id);
      expect(fix.status, `${issue.rule_id}: ${JSON.stringify(fix.judge_report?.summaryPlain)}`).toBe(
        "awaiting_approval",
      );
      expect(fix.tier).toBe("amber"); // Green runs as Amber in the strict trust month (spec section 7)
      expect(fix.pr_url).toMatch(/\/pull\/\d+$/);
      expect(fix.preview_url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      await approveAndPublish(fix.id);
      const live = await fixOf(issue.id);
      expect(live.status, issue.rule_id).toBe("live");
    }
    const text = async (p: string) => (await fetch(`${origin}${p}`)).text();
    expect(await text("/")).toContain('"@type":["Organization","LocalBusiness"]');
    expect(await text("/sitemap.xml")).toContain("<lastmod>");
    expect(await text("/llms.txt")).toContain("# Studio Nord");
    const { count } = await admin()
      .from("deploys")
      .select("id", { count: "exact", head: true })
      .eq("site_id", A.siteId)
      .eq("is_rollback", false);
    expect(count).toBeGreaterThanOrEqual(5);
  }, 300_000);

  it("the Judge stops a deliberately bad change", async () => {
    const { data: issue } = await admin()
      .from("issues")
      .select("id")
      .eq("site_id", A.siteId)
      .eq("rule_id", "R012")
      .eq("status", "open")
      .limit(1)
      .single();
    const fix = await runFix(issue!.id, "bad_change");
    expect(fix.status).toBe("failed");
    expect(fix.judge_report.passed).toBe(false);
    expect(fix.judge_report.summaryPlain).toMatch(/noindex/);
    expect(await (await fetch(`${origin}/`)).text()).not.toContain("noindex");
  }, 180_000);

  it("Sentinel rolls back a change that slows the page after release", async () => {
    const { data: issue } = await admin()
      .from("issues")
      .select("id")
      .eq("site_id", A.siteId)
      .eq("rule_id", "R012")
      .in("status", ["open"])
      .limit(1)
      .single();
    const fix = await runFix(issue!.id, "slow_after_release");
    expect(fix.status, JSON.stringify(fix.judge_report?.summaryPlain)).toBe("awaiting_approval");
    await approveAndPublish(fix.id);
    expect(await (await fetch(`${origin}/`)).text()).toContain("Date.now() - t < 3000");
    await drain(["watch"]);
    const after = await fixOf(issue!.id);
    expect(after.status).toBe("rolled_back");
    const { data: rb } = await admin()
      .from("rollbacks")
      .select("reason, triggered_by")
      .eq("fix_id", fix.id)
      .single();
    expect(rb!.triggered_by).toBe("sentinel");
    expect(rb!.reason).toMatch(/largest content paint/);
    expect(await (await fetch(`${origin}/`)).text()).not.toContain("Date.now() - t < 3000");
  }, 240_000);
});
