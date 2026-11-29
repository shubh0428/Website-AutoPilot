// What a Google connection card says after Radar checks it. A card must never stay on "Connecting":
// the check either turns it Connected or says in plain English what is missing.
import { GoogleApiError } from "@autopilot/connectors";
import type { Db } from "@autopilot/core";

export type GoogleCardType = "gsc" | "ga4";

const WHAT: Record<GoogleCardType, { name: string; role: string }> = {
  gsc: { name: "Search Console", role: "Full user" },
  ga4: { name: "Google Analytics", role: "Viewer" },
};

/** The message shown on the card when a check fails. Never contains the key. */
export function plainGoogleError(type: GoogleCardType, err: unknown, email: string): string {
  const { name, role } = WHAT[type];
  if (err instanceof GoogleApiError) {
    if (err.kind === "no_access")
      return `Google says ${email} cannot read this ${name} property yet. Add it as ${role}, check the property name, then press "I added it" again.`;
    if (err.kind === "api_disabled")
      return `A Google service our account needs for ${name} is switched off on our side. We are fixing it, so press "I added it" again in a few minutes.`;
    if (err.kind === "bad_key")
      return "Google did not accept our service account key. This is on our side and needs no action from you.";
  }
  const detail = err instanceof Error ? err.message.slice(0, 160) : "unknown error";
  return `${name} could not be read just now (${detail}). Press "I added it" again in a few minutes.`;
}

/**
 * Records a check result on the site's connection row. A connecting card becomes Connected or Needs
 * attention. A connected card only drops to Needs attention when Google says access is gone, so one
 * network blip never flips it. The message lives in meta.check_error and is cleared on success.
 */
export async function recordGoogleCheck(
  db: Db,
  siteId: string,
  type: GoogleCardType,
  result: { ok: true } | { ok: false; err: unknown; email: string },
): Promise<void> {
  const { data: row } = await db
    .from("connections")
    .select("id, status, meta")
    .eq("site_id", siteId)
    .eq("type", type)
    .maybeSingle();
  if (!row || (row.status !== "connecting" && row.status !== "connected" && row.status !== "needs_attention"))
    return;
  const meta = { ...((row.meta as Record<string, unknown> | null) ?? {}) };
  const checkedAt = new Date().toISOString();
  if (result.ok) {
    delete meta.check_error;
    await db
      .from("connections")
      .update({ status: "connected", meta, last_checked_at: checkedAt })
      .eq("id", row.id);
    return;
  }
  const authFailure =
    result.err instanceof GoogleApiError &&
    (result.err.kind === "no_access" || result.err.kind === "bad_key");
  if (row.status === "connected" && !authFailure) return;
  meta.check_error = plainGoogleError(type, result.err, result.email);
  await db
    .from("connections")
    .update({ status: "needs_attention", meta, last_checked_at: checkedAt })
    .eq("id", row.id);
}
