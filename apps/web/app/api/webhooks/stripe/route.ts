import { NextResponse } from "next/server";
import { mapStripeEvent, parseStripeEvent, verifyStripeSignature } from "@/lib/billing";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (status: number, message: string) => NextResponse.json({ message }, { status });

/**
 * Stripe billing webhook. Verifies the signature, then updates the org's plan and billing status with the
 * service role, records an events row (source stripe, deduplicated by Stripe event id) and an audit row.
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return reply(503, "Billing webhooks are not switched on.");
  const payload = await req.text();
  if (!verifyStripeSignature(payload, req.headers.get("stripe-signature"), secret))
    return reply(400, "Bad signature.");
  const evt = parseStripeEvent(payload);
  if (!evt) return reply(400, "Not a Stripe event.");
  const mapped = mapStripeEvent(evt);
  if (!mapped) return reply(200, "Ignored.");

  const db = supabaseAdmin();
  // Find the org: the id Stripe carries back from Checkout, else the stored subscription or customer.
  let orgId: string | null = null;
  if (mapped.orgId) {
    const { data } = await db.from("orgs").select("id").eq("id", mapped.orgId).maybeSingle();
    orgId = data?.id ?? null;
  }
  for (const [column, value] of [
    ["billing_subscription_id", mapped.subscriptionId],
    ["billing_customer_id", mapped.customerId],
  ] as const) {
    if (orgId || !value) continue;
    const { data } = await db.from("orgs").select("id").eq(column, value).limit(1).maybeSingle();
    orgId = data?.id ?? null;
  }
  if (!orgId) {
    console.warn(`stripe ${evt.type} ${evt.id}: no matching workspace`);
    return reply(200, "No matching workspace.");
  }

  // Deduplicate retries: the unique dedupe_key makes a repeat delivery a no op.
  const { error: eventError } = await db.from("events").insert({
    org_id: orgId,
    source: "stripe",
    type: evt.type,
    dedupe_key: `stripe:${evt.id}`,
    payload: { stripe_event_id: evt.id, patch: mapped.patch },
    processed: true,
  });
  if (eventError?.code === "23505") return reply(200, "Already processed.");
  if (eventError) {
    console.error(`stripe ${evt.id}: event insert failed (${eventError.code})`);
    return reply(500, "Could not record the event.");
  }

  const { error: updateError } = await db.from("orgs").update(mapped.patch).eq("id", orgId);
  if (updateError) {
    // Let Stripe retry: drop the dedupe row so the retry is processed.
    await db.from("events").delete().eq("dedupe_key", `stripe:${evt.id}`);
    console.error(`stripe ${evt.id}: org update failed (${updateError.code})`);
    return reply(500, "Could not update the workspace.");
  }

  await db.from("audit_log").insert({
    org_id: orgId,
    actor: "stripe",
    action: mapped.action,
    target: orgId,
    reason: mapped.summary,
  });
  return reply(200, "Done.");
}
