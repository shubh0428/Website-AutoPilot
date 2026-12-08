"use server";
// Starting the crawl that the page tabs are built from. It is a job like any other: request_job
// checks the member's role and the kill switch before anything is queued.
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export type ScanResult = { ok: true } | { ok: false; error: string };

const PAGE = "/[org]/sites/[siteId]/design";

/** Plain sentences for the usual queue failures. */
function plainError(message: string): string {
  if (message.includes("kill switch")) return "Autopilot is paused for this site. Turn it back on first.";
  if (message.includes("not allowed")) return "Only owners and admins can start a scan.";
  return "The scan could not be started. Try again shortly.";
}

/**
 * Reads the site and writes down what each page is made of. The tabs on this screen are built from
 * what it finds, so there is nothing to show until it has run once.
 */
export async function scanSiteStructure(siteId: string): Promise<ScanResult> {
  const sb = await supabaseServer();
  const { error } = await sb.rpc("request_job", {
    _site: siteId,
    _job_type: "design_structure",
    _input: {},
  });
  if (error) return { ok: false, error: plainError(error.message) };
  revalidatePath(PAGE, "page");
  return { ok: true };
}
