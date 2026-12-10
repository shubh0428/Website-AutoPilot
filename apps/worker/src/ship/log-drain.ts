// Setting up the Vercel log drain that tells us which crawlers visited which pages.
//
// The drain posts every request Vercel served to an endpoint of ours. We prove the post is really
// for this site with a token in the URL, and only the hash of that token is kept: the token itself
// exists for the moment it takes to hand it to Vercel and is never stored, logged or shown.

import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export type DrainResult =
  | { ok: true; created: boolean }
  | { ok: false; reason: string; blockedBy: string };

const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Makes sure this site has a working log drain, creating one if it has none.
 *
 * Returns a plain reason rather than throwing, because a drain that cannot be set up is a thing to
 * report on the dashboard, not a crash: everything else the bot log check does still works once
 * there is data, and the owner is the only one who can widen a token's permissions.
 */
export async function ensureLogDrain(
  db: SupabaseClient,
  siteId: string,
  webBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DrainResult> {
  const { data: conn } = await db
    .from("connections")
    .select("meta, vault_secret_id")
    .eq("site_id", siteId)
    .eq("type", "vercel")
    .maybeSingle();
  const meta = (conn?.meta ?? {}) as { webhook_token_sha256?: string; project_id?: string };
  if (meta.webhook_token_sha256) return { ok: true, created: false };
  if (!conn?.vault_secret_id || !meta.project_id)
    return { ok: false, reason: "Vercel is not connected for this site", blockedBy: "vercel" };

  const { data: secret } = await db.rpc("read_secret", { _id: conn.vault_secret_id });
  const token = typeof secret === "string" ? secret.trim() : "";
  if (!token) return { ok: false, reason: "the Vercel key could not be read", blockedBy: "vercel" };

  // Generated here, handed straight to Vercel, and only its hash kept.
  const drainToken = randomBytes(32).toString("hex");
  const url = `${webBaseUrl.replace(/\/$/, "")}/api/webhooks/vercel-logs?site=${siteId}&token=${drainToken}`;

  const res = await fetchImpl("https://api.vercel.com/v2/integrations/log-drains", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      name: "Autopilot crawler visits",
      url,
      deliveryFormat: "json",
      sources: ["static", "external", "edge"],
      projectIds: [meta.project_id],
    }),
  });

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    const message = body.error?.message ?? `Vercel answered ${res.status}`;
    // The usual cause by a wide margin: a key that can deploy but was never given log access.
    const scope = res.status === 403 || /permission/i.test(message);
    return {
      ok: false,
      reason: scope
        ? "your Vercel key is not allowed to set up log drains, so it needs replacing with one that has log drain access"
        : message,
      blockedBy: "vercel log drain permission",
    };
  }

  await db
    .from("connections")
    .update({ meta: { ...meta, webhook_token_sha256: sha256Hex(drainToken) } })
    .eq("site_id", siteId)
    .eq("type", "vercel");
  return { ok: true, created: true };
}
