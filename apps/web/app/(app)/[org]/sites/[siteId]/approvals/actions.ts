"use server";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export type DecideResult = { ok: true } | { ok: false; error: string; failed: string[] };

/**
 * Records a decision on one or more pending approvals through decide_approval,
 * which checks the user's role and that each approval is still pending.
 */
export async function decideApprovals(
  approvalIds: string[],
  decision: "approved" | "rejected",
  reason: string | null,
): Promise<DecideResult> {
  if (decision !== "approved" && decision !== "rejected") {
    return { ok: false, error: "Unknown decision.", failed: approvalIds };
  }
  const sb = await supabaseServer();
  const note = reason?.trim().slice(0, 500) || null;
  const failed: string[] = [];
  let message = "";
  for (const id of approvalIds) {
    const { error } = await sb.rpc("decide_approval", { _approval: id, _decision: decision, _reason: note });
    if (!error) continue;
    failed.push(id);
    message = error.message.includes("already decided")
      ? "Someone already decided this change."
      : error.message.includes("not allowed")
        ? "Your role cannot approve or reject changes."
        : "The decision could not be saved. Try again.";
  }
  revalidatePath("/[org]/sites/[siteId]/approvals", "page");
  return failed.length ? { ok: false, error: message, failed } : { ok: true };
}
