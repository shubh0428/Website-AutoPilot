"use server";
import {
  BILLING_OFF_MESSAGE,
  billingEnabled,
  createCheckoutSession,
  createPortalSession,
  isPlanId,
  priceIdFor,
  requireOrg,
} from "@/lib/billing";
import { publicEnv } from "@/lib/env";

export type BillingActionResult = { ok: true; url: string } | { ok: false; error: string; off?: boolean };

const OWNERS_ONLY = "Only the workspace owner can change the plan.";

/** Opens Stripe Checkout for a plan, or the billing portal when a subscription already exists. */
export async function choosePlan(orgSlug: string, plan: string): Promise<BillingActionResult> {
  const ctx = await requireOrg(orgSlug);
  if (ctx.role !== "owner") return { ok: false, error: OWNERS_ONLY };
  if (!isPlanId(plan)) return { ok: false, error: "That plan does not exist." };
  if (!billingEnabled()) return { ok: false, off: true, error: BILLING_OFF_MESSAGE };
  const returnUrl = `${publicEnv.appUrl}/${ctx.org.slug}/billing`;
  const { org } = ctx;
  if (org.billing_customer_id && org.billing_subscription_id && org.billing_status !== "canceled")
    return createPortalSession(org.billing_customer_id, returnUrl);
  const priceId = priceIdFor(plan);
  if (!priceId) return { ok: false, error: "This plan is not on sale yet." };
  return createCheckoutSession({
    orgId: org.id,
    plan,
    priceId,
    sites: ctx.sites.length,
    customerId: org.billing_customer_id,
    email: ctx.email,
    returnUrl,
  });
}

/** Stripe billing portal: payment card, invoices and cancelling. */
export async function openBillingPortal(orgSlug: string): Promise<BillingActionResult> {
  const ctx = await requireOrg(orgSlug);
  if (ctx.role !== "owner") return { ok: false, error: OWNERS_ONLY };
  if (!billingEnabled()) return { ok: false, off: true, error: BILLING_OFF_MESSAGE };
  if (!ctx.org.billing_customer_id)
    return { ok: false, error: "There are no payment details yet. Choose a plan first." };
  return createPortalSession(ctx.org.billing_customer_id, `${publicEnv.appUrl}/${ctx.org.slug}/billing`);
}
