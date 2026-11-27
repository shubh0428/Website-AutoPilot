"use server";
import { revalidatePath } from "next/cache";
import { JOB_TYPES, isAgentName } from "@autopilot/core";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

type Result = { ok: boolean; error?: string };

const USER_JOBS = new Set(["demo", "full_scan", "oracle_panel", "report", "watch"]);

/** Plain sentence for the usual RPC failures. */
function rpcError(message: string, fallback: string): string {
  if (message.includes("kill switch"))
    return "Autopilot is paused for this site. Turn the kill switch off first.";
  if (message.includes("not allowed")) return "Your role cannot do that on this site.";
  if (message.includes("already decided")) return "Someone already decided on this change.";
  return fallback;
}

/** Revalidates every screen under the site layout so the top bar, nav badge and pages agree. */
const refreshSite = () => revalidatePath("/[org]/sites/[siteId]", "layout");

/** Starts a job through request_job, which checks the user's role and the kill switch. */
export async function startJob(
  siteId: string,
  jobType: string,
): Promise<{ ok: boolean; error?: string; runId?: string }> {
  if (!(JOB_TYPES as readonly string[]).includes(jobType) || !USER_JOBS.has(jobType)) {
    return { ok: false, error: "That job cannot be started from here." };
  }
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("request_job", { _site: siteId, _job_type: jobType, _input: {} });
  if (error) return { ok: false, error: rpcError(error.message, "The job could not be queued. Try again.") };
  return { ok: true, runId: data as string };
}

/** Turns autopilot on or off. RLS lets only owners and admins update the site. */
export async function setAutopilot(siteId: string, enabled: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("sites")
    .update({ autopilot_enabled: enabled })
    .eq("id", siteId)
    .select("id");
  if (error || !data?.length) {
    return { ok: false, error: "Autopilot could not be changed. Only owners and admins can do this." };
  }
  refreshSite();
  return { ok: true };
}

/** Stops or restarts every agent on the site through set_kill_switch. */
export async function setKillSwitch(siteId: string, on: boolean): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_kill_switch", {
    _site: siteId,
    _on: on,
    _reason: on ? "Kill switch pressed in the dashboard" : "Agents turned back on in the dashboard",
  });
  if (error) {
    return {
      ok: false,
      error: rpcError(
        error.message,
        on ? "The agents could not be stopped. Try again." : "The agents could not be restarted. Try again.",
      ),
    };
  }
  refreshSite();
  return { ok: true };
}

/** Pauses or resumes one agent on this site ("Pause this agent" in the agent drawer). */
export async function setAgentPaused(siteId: string, agent: string, paused: boolean): Promise<Result> {
  if (!isAgentName(agent)) return { ok: false, error: "Unknown agent." };
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_agent_paused", { _site: siteId, _agent: agent, _paused: paused });
  if (error)
    return { ok: false, error: rpcError(error.message, `${agent} could not be changed. Try again.`) };
  return { ok: true };
}

/** One click rollback of a live change (spec section 12): Sentinel restores the previous version. */
export async function rollBackChange(siteId: string, fixId: string): Promise<Result> {
  const sb = await supabaseServer();
  const { error } = await sb.rpc("request_job", {
    _site: siteId,
    _job_type: "rollback",
    _input: { fix_id: fixId, reason: "Rolled back from the dashboard" },
    _idempotency_key: `rollback-${fixId}`,
  });
  if (error)
    return { ok: false, error: rpcError(error.message, "The rollback could not be started. Try again.") };
  refreshSite();
  return { ok: true };
}

/** Approves or rejects a pending change through decide_approval. */
export async function decideApproval(
  siteId: string,
  approvalId: string,
  decision: "approved" | "rejected",
  reason?: string,
): Promise<Result> {
  if (decision !== "approved" && decision !== "rejected") return { ok: false, error: "Unknown decision." };
  const sb = await supabaseServer();
  const { error } = await sb.rpc("decide_approval", {
    _approval: approvalId,
    _decision: decision,
    _reason: reason?.trim().slice(0, 500) || null,
  });
  if (error)
    return { ok: false, error: rpcError(error.message, "The decision could not be saved. Try again.") };
  refreshSite();
  return { ok: true };
}

/**
 * Signed links for evidence screenshots stored under this site's folder in the private bucket.
 * Membership is checked first through RLS; the service role only signs paths inside the site folder.
 */
export async function signScreenshots(siteId: string, paths: string[]): Promise<Record<string, string>> {
  const wanted = [...new Set(paths)]
    .filter((p) => p.startsWith(`${siteId}/`) && !p.includes(".."))
    .slice(0, 12);
  if (!wanted.length) return {};
  const sb = await supabaseServer();
  const { data: site } = await sb.from("sites").select("id").eq("id", siteId).maybeSingle();
  if (!site) return {};
  const { data } = await supabaseAdmin().storage.from("screenshots").createSignedUrls(wanted, 600);
  const out: Record<string, string> = {};
  for (const s of data ?? []) if (s.path && s.signedUrl) out[s.path] = s.signedUrl;
  return out;
}
