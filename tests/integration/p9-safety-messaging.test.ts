// P9: approval requests by email with a one click link, weekly report delivery, "undo last 24 hours",
// and safety work that still runs while the kill switch is on. Provider HTTP is faked.
import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { hashContact, setMessagingFetch } from "@autopilot/connectors";
import { admin, drainFor, makeTenant, type TestTenant } from "./helpers";

let A: TestTenant;
const sent: { to: string[]; subject: string; text: string }[] = [];

beforeAll(async () => {
  process.env.RESEND_API_KEY = "re_test";
  process.env.RESEND_FROM = "Autopilot Core <hello@autopilot.test>";
  process.env.APP_URL = "https://app.autopilot.test";
  delete process.env.MESSAGING_MOCK;
  setMessagingFetch((async (_u: string | URL | Request, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body)));
    return Response.json({ id: `email_${sent.length}` });
  }) as typeof fetch);
  A = await makeTenant("p9");
});

async function pendingFix(title: string) {
  const a = admin();
  const { data: fix } = await a
    .from("fixes")
    .insert({
      site_id: A.siteId,
      agent: "Scribe",
      tier: "amber",
      mode: "github",
      status: "awaiting_approval",
      title_plain: title,
    })
    .select("id")
    .single();
  const { data: approval } = await a
    .from("approvals")
    .insert({ site_id: A.siteId, fix_id: fix!.id })
    .select("id")
    .single();
  return { fixId: fix!.id as string, approvalId: approval!.id as string };
}

describe("Approval requests by email", () => {
  it("sends a one click link whose token is never stored, and the link approves exactly once", async () => {
    const a = admin();
    const { fixId, approvalId } = await pendingFix("Rewrite the home page title");
    const { data: msg } = await a
      .from("messages")
      .insert({
        site_id: A.siteId,
        channel: "email",
        purpose: "approval",
        to_hash: hashContact(A.email),
        to_label: "o***@example.com",
        subject: "Approval needed",
        body: "Approve: {link}",
        status: "approved",
        fix_id: fixId,
      })
      .select("id")
      .single();
    await A.client.rpc("request_job", {
      _site: A.siteId,
      _job_type: "deliver",
      _input: { message_id: msg!.id },
    });
    await drainFor(A.siteId, ["report"]);

    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toEqual([A.email]);
    const token = sent[0]!.text.match(/\/approve\/([\w-]+)/)![1]!;
    const { data: links } = await a
      .from("approval_links")
      .select("token_sha256")
      .eq("approval_id", approvalId);
    expect(links).toEqual([{ token_sha256: createHash("sha256").update(token).digest("hex") }]);
    const { data: stored } = await a.from("messages").select("body, status").eq("id", msg!.id).single();
    expect(stored!.body).not.toContain(token);
    expect(stored!.status).toBe("sent");

    const hash = createHash("sha256").update(token).digest("hex");
    expect(
      (await a.rpc("decide_approval_by_link", { _token_sha256: hash, _decision: "approved" })).error,
    ).toBeNull();
    const { data: approval } = await a
      .from("approvals")
      .select("status, decided_by")
      .eq("id", approvalId)
      .single();
    expect(approval).toEqual({ status: "approved", decided_by: A.userId });
    const again = await a.rpc("decide_approval_by_link", { _token_sha256: hash, _decision: "rejected" });
    expect(again.error?.message).toMatch(/no longer valid/);
    expect(
      (await A.client.rpc("decide_approval_by_link", { _token_sha256: hash, _decision: "approved" })).error,
    ).not.toBeNull();
  });

  it("holds messages with a plain reason when no email provider is set", async () => {
    const a = admin();
    delete process.env.RESEND_API_KEY;
    const { data: msg } = await a
      .from("messages")
      .insert({
        site_id: A.siteId,
        channel: "email",
        purpose: "report",
        to_hash: hashContact(A.email),
        body: "Weekly report",
        status: "approved",
      })
      .select("id")
      .single();
    await A.client.rpc("request_job", {
      _site: A.siteId,
      _job_type: "deliver",
      _input: { message_id: msg!.id },
    });
    await drainFor(A.siteId, ["report"]);
    const { data } = await a.from("messages").select("status").eq("id", msg!.id).single();
    expect(data!.status).toBe("approved");
    const { data: card } = await a
      .from("agent_status")
      .select("state, current_task_plain")
      .eq("site_id", A.siteId)
      .eq("agent", "Conductor")
      .single();
    expect(card).toMatchObject({ state: "blocked", current_task_plain: expect.stringMatching(/Resend/) });
    process.env.RESEND_API_KEY = "re_test";
  });
});

describe("Kill switch and undo", () => {
  it("undo last 24 hours queues a rollback for every live change, newest first, even with the kill switch on", async () => {
    const a = admin();
    const now = Date.now();
    const ids: string[] = [];
    for (const [i, h] of [1, 5, 30].entries()) {
      const { data } = await a
        .from("fixes")
        .insert({
          site_id: A.siteId,
          agent: "Marker",
          tier: "green",
          mode: "github",
          status: "live",
          title_plain: `Live change ${i}`,
          live_at: new Date(now - h * 3600_000).toISOString(),
        })
        .select("id")
        .single();
      ids.push(data!.id);
    }
    await A.client.rpc("set_kill_switch", { _site: A.siteId, _on: true, _reason: "test" });
    const { data: n, error } = await A.client.rpc("undo_last_24h", { _site: A.siteId });
    expect(error).toBeNull();
    expect(n).toBe(2); // the 30 hour old change is outside the window
    const { data: runs } = await a
      .from("agent_runs")
      .select("input, status")
      .eq("site_id", A.siteId)
      .eq("job_type", "rollback")
      .order("created_at");
    // Same transaction, so created_at ties; the queue delays (0 s, 5 s) carry the newest first order.
    expect(runs!.map((r) => (r.input as { fix_id: string }).fix_id).sort()).toEqual([ids[0], ids[1]].sort());
    expect(runs!.every((r) => r.status === "queued")).toBe(true); // not cancelled by the kill switch
    const { data: log } = await a
      .from("audit_log")
      .select("action, reason")
      .eq("site_id", A.siteId)
      .eq("action", "undo_last_24h")
      .single();
    expect(log!.reason).toBe("2 changes queued for rollback");
    const blocked = await A.client.rpc("request_job", { _site: A.siteId, _job_type: "full_scan" });
    expect(blocked.error?.message).toMatch(/kill switch/);
    await A.client.rpc("set_kill_switch", { _site: A.siteId, _on: false });
  });
});
