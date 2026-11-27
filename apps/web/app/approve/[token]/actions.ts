"use server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { tokenHash } from "./token";

export type LinkDecisionResult =
  { ok: true; decision: "approved" | "rejected" } | { ok: false; error: string };

const INVALID = "This link no longer works. It was already used or has expired.";
const ERRORS: [RegExp, string][] = [
  [/no longer valid/, INVALID],
  [/already decided/, "Someone already decided on this change."],
  [/not allowed/, "Your account can no longer approve changes for this site."],
];

/**
 * One click decision from an email or WhatsApp link. The visitor may not be signed in: the token is the
 * credential. decide_approval_by_link (service role only) checks the link, marks it used and decides as
 * the link's user, through the same path as decide_approval.
 */
export async function decideByLink(
  token: string,
  decision: string,
  reason: string,
): Promise<LinkDecisionResult> {
  const hash = tokenHash(token);
  if (!hash) return { ok: false, error: INVALID };
  if (decision !== "approved" && decision !== "rejected")
    return { ok: false, error: "Choose approve or reject." };
  const note = reason.trim().slice(0, 500);
  const { error } = await supabaseAdmin().rpc("decide_approval_by_link", {
    _token_sha256: hash,
    _decision: decision,
    _reason: note || null,
  });
  if (error) {
    const known = ERRORS.find(([re]) => re.test(error.message));
    if (!known) console.error(`approval link decision failed (${error.code})`);
    return { ok: false, error: known?.[1] ?? "The decision could not be saved. Try again in a minute." };
  }
  return { ok: true, decision };
}
