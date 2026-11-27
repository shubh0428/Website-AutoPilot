"use server";
import { JOB_TYPES } from "@autopilot/core";
import { supabaseServer } from "@/lib/supabase/server";

const USER_JOBS = new Set(["demo", "full_scan", "oracle_panel", "report", "watch"]);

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
  if (error) {
    const msg = error.message.includes("kill switch")
      ? "Autopilot is paused for this site. Turn the kill switch off first."
      : error.message.includes("not allowed")
        ? "Your role cannot start jobs on this site."
        : "The job could not be queued. Try again.";
    return { ok: false, error: msg };
  }
  return { ok: true, runId: data as string };
}
