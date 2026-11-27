// Drives the real fix pipeline on the demo site through the running worker (mock GitHub and Vercel).
import type { SupabaseClient } from "@supabase/supabase-js";
import { admin, log, requestJob, sleep, waitForRun } from "./lib";

/** Rules whose fixes the mock test site can show well, best first. */
export const FIXABLE = [
  "R018",
  "R015",
  "R006",
  "R014",
  "R011",
  "R012",
  "R013",
  "R016",
  "R010",
  "R004",
  "R002",
];

export interface FixRow {
  id: string;
  status: string;
  title_plain: string;
  tier: string;
  agent: string;
  issue_id: string;
}

/** Open issues with an automatic fix and no fix in progress yet, best first. */
export async function fixableIssues(siteId: string) {
  const [{ data: issues }, { data: busy }] = await Promise.all([
    admin
      .from("issues")
      .select("id, rule_id, title_plain")
      .eq("site_id", siteId)
      .in("status", ["open", "regressed"]),
    admin
      .from("fixes")
      .select("issue_id")
      .eq("site_id", siteId)
      .in("status", ["drafting", "testing", "awaiting_approval", "approved", "publishing", "live"]),
  ]);
  const taken = new Set((busy ?? []).map((f) => f.issue_id));
  return (issues ?? [])
    .filter((i) => FIXABLE.includes(i.rule_id) && !taken.has(i.id))
    .sort((a, b) => FIXABLE.indexOf(a.rule_id) - FIXABLE.indexOf(b.rule_id));
}

/** Runs one fix job: the agent writes the change, opens a pull request, Judge checks the preview. */
export async function draftFix(siteId: string, issueId: string, testHook?: "slow_after_release") {
  const run = await requestJob(siteId, "fix", { issue_id: issueId, ...(testHook ? { testHook } : {}) });
  await waitForRun(run, 240_000);
  const { data } = await admin
    .from("fixes")
    .select("id, status, title_plain, tier, agent, issue_id")
    .eq("issue_id", issueId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as FixRow | null) ?? null;
}

export async function waitForFix(fixId: string, statuses: string[], timeoutMs = 240_000) {
  const end = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < end) {
    const { data } = await admin.from("fixes").select("status").eq("id", fixId).single();
    last = data?.status ?? "";
    if (statuses.includes(last)) return last;
    await sleep(2000);
  }
  return last;
}

/** The owner approves through their own permissions, exactly like the Approve button. */
export async function approve(owner: SupabaseClient, fixId: string) {
  const { data: a } = await admin
    .from("approvals")
    .select("id")
    .eq("fix_id", fixId)
    .eq("status", "pending")
    .single();
  const { error } = await owner.rpc("decide_approval", { _approval: a!.id, _decision: "approved" });
  if (error) throw new Error(`Approval failed: ${error.message}`);
  log(
    `Approved "${(await admin.from("fixes").select("title_plain").eq("id", fixId).single()).data?.title_plain}"`,
  );
}
