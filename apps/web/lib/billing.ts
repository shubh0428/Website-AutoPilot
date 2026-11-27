import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import type { Role } from "./auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabaseServer } from "./supabase/server";
import { resolveWhiteLabel, WHITE_LABEL_DEFAULT, type WhiteLabel } from "./white-label";

// Pricing shape (spec section 30): per site per month, tiers by pages, languages and AI prompt panels.
// Every price and limit below is a PLACEHOLDER until the owner sets real values. The UI says
// "Prices to be confirmed" while PRICES_CONFIRMED is false.
export const PRICES_CONFIRMED = false;

export type PlanId = "starter" | "growth" | "scale" | "agency";
export type OrgPlan = PlanId | "trial";
export type BillingStatus = "trial" | "active" | "past_due" | "canceled";

export interface Plan {
  id: PlanId;
  name: string;
  /** Euros per site per month. Placeholder. */
  eurPerSiteMonth: number;
  /** Most sites in one workspace; null means no limit. */
  maxSites: number | null;
  pagesPerSite: number;
  languagesPerSite: number;
  promptPanelsPerSite: number;
  whiteLabel: boolean;
  summary: string;
}

export const PLANS: readonly Plan[] = [
  {
    id: "starter",
    name: "Starter",
    eurPerSiteMonth: 49,
    maxSites: 1,
    pagesPerSite: 100,
    languagesPerSite: 1,
    promptPanelsPerSite: 1,
    whiteLabel: false,
    summary: "One small site in one language.",
  },
  {
    id: "growth",
    name: "Growth",
    eurPerSiteMonth: 149,
    maxSites: 5,
    pagesPerSite: 1000,
    languagesPerSite: 3,
    promptPanelsPerSite: 3,
    whiteLabel: false,
    summary: "Growing sites with a few languages.",
  },
  {
    id: "scale",
    name: "Scale",
    eurPerSiteMonth: 399,
    maxSites: 20,
    pagesPerSite: 10000,
    languagesPerSite: 10,
    promptPanelsPerSite: 10,
    whiteLabel: false,
    summary: "Large catalogues and many languages.",
  },
  {
    id: "agency",
    name: "Agency",
    eurPerSiteMonth: 299,
    maxSites: null,
    pagesPerSite: 10000,
    languagesPerSite: 10,
    promptPanelsPerSite: 10,
    whiteLabel: true,
    summary: "Many client sites under your own brand and reports.",
  },
];

/** The free trial runs with Starter limits. */
export const TRIAL_LIMITS = PLANS[0]!;

export const planById = (id: string): Plan | null => PLANS.find((p) => p.id === id) ?? null;
export const isPlanId = (id: string): id is PlanId => PLANS.some((p) => p.id === id);
export const limitsFor = (plan: string): Plan => planById(plan) ?? TRIAL_LIMITS;

export const BILLING_OFF_MESSAGE = "Billing is not switched on yet. Your workspace stays on the free trial.";

/** Environment variables; a parameter so tests can pass their own. */
type Env = Record<string, string | undefined>;

/** Stripe is used only with a secret key and without BILLING_MOCK=1. */
export function billingEnabled(env: Env = process.env): boolean {
  return env.BILLING_MOCK !== "1" && Boolean(env.STRIPE_SECRET_KEY);
}

export function priceIdFor(plan: PlanId, env: Env = process.env): string | null {
  return env[`STRIPE_PRICE_${plan.toUpperCase()}`] || null;
}

export function planForPrice(priceId: string | null | undefined, env: Env = process.env): PlanId | null {
  if (!priceId) return null;
  return PLANS.find((p) => priceIdFor(p.id, env) === priceId)?.id ?? null;
}

// ---------------------------------------------------------------------------
// Webhook signature (Stripe scheme: header "t=<unix>,v1=<hex>[,v1=<hex>]", HMAC SHA256 of "<t>.<payload>")
// ---------------------------------------------------------------------------

export const SIGNATURE_TOLERANCE_S = 300;

export function signStripePayload(payload: string, secret: string, t: number): string {
  return createHmac("sha256", secret).update(`${t}.${payload}`, "utf8").digest("hex");
}

export function verifyStripeSignature(
  payload: string,
  header: string | null | undefined,
  secret: string | null | undefined,
  nowS: number = Math.floor(Date.now() / 1000),
  toleranceS: number = SIGNATURE_TOLERANCE_S,
): boolean {
  if (!header || !secret) return false;
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq < 1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t" && /^\d+$/.test(value)) t = Number(value);
    else if (key === "v1" && /^[0-9a-f]{64}$/i.test(value)) sigs.push(value.toLowerCase());
  }
  if (t === null || sigs.length === 0 || Math.abs(nowS - t) > toleranceS) return false;
  const expected = Buffer.from(signStripePayload(payload, secret, t), "hex");
  return sigs.some((s) => timingSafeEqual(Buffer.from(s, "hex"), expected));
}

// ---------------------------------------------------------------------------
// Event mapping: Stripe event to an orgs update
// ---------------------------------------------------------------------------

const StripeEventSchema = z.object({
  id: z.string(),
  type: z.string(),
  data: z.object({ object: z.record(z.string(), z.unknown()) }),
});
export type StripeEvent = z.infer<typeof StripeEventSchema>;

/** Parses a raw webhook body. Null when it is not a Stripe event. */
export function parseStripeEvent(raw: string): StripeEvent | null {
  try {
    const r = StripeEventSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

// Stripe sends ids as strings, or as objects when expanded.
const StripeRef = z
  .union([z.string(), z.object({ id: z.string() })])
  .nullish()
  .transform((v) => (typeof v === "string" ? v : (v?.id ?? null)) || null);
const Metadata = z
  .record(z.string(), z.string())
  .nullish()
  .transform((m) => m ?? {});

const CheckoutSession = z.object({
  mode: z.string().nullish(),
  client_reference_id: z.string().nullish(),
  customer: StripeRef,
  subscription: StripeRef,
  metadata: Metadata,
});

const Subscription = z.object({
  id: z.string(),
  status: z.string().nullish(),
  customer: StripeRef,
  metadata: Metadata,
  items: z.object({ data: z.array(z.object({ price: z.object({ id: z.string() }).nullish() })) }).nullish(),
});

export interface OrgBillingPatch {
  plan?: OrgPlan;
  billing_status?: BillingStatus;
  billing_customer_id?: string;
  billing_subscription_id?: string;
}

export interface MappedStripeEvent {
  /** Org id from client_reference_id or metadata, when Stripe carries it. */
  orgId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  patch: OrgBillingPatch;
  /** Plain sentence for the audit log. */
  summary: string;
  action: "billing.checkout" | "billing.updated" | "billing.canceled";
}

const STATUS_WORDS: Record<BillingStatus, string> = {
  trial: "on trial",
  active: "active",
  past_due: "payment overdue",
  canceled: "cancelled",
};

/** Stripe subscription status to ours. Unknown statuses leave the org unchanged. */
export function statusFromStripe(s: string | null | undefined): BillingStatus | null {
  switch (s) {
    case "active":
      return "active";
    case "trialing":
      return "trial";
    case "past_due":
    case "unpaid":
    case "incomplete":
    case "paused":
      return "past_due";
    case "canceled":
    case "incomplete_expired":
      return "canceled";
    default:
      return null;
  }
}

export function mapStripeEvent(evt: StripeEvent, env: Env = process.env): MappedStripeEvent | null {
  switch (evt.type) {
    case "checkout.session.completed": {
      const parsed = CheckoutSession.safeParse(evt.data.object);
      if (!parsed.success || parsed.data.mode !== "subscription") return null;
      const s = parsed.data;
      const plan = s.metadata.plan && isPlanId(s.metadata.plan) ? s.metadata.plan : undefined;
      const patch: OrgBillingPatch = { billing_status: "active" };
      if (plan) patch.plan = plan;
      if (s.customer) patch.billing_customer_id = s.customer;
      if (s.subscription) patch.billing_subscription_id = s.subscription;
      return {
        orgId: s.client_reference_id || s.metadata.org_id || null,
        customerId: s.customer,
        subscriptionId: s.subscription,
        patch,
        summary: `Checkout finished: ${plan ? planById(plan)!.name : "the chosen"} plan is active`,
        action: "billing.checkout",
      };
    }
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const parsed = Subscription.safeParse(evt.data.object);
      if (!parsed.success) return null;
      const s = parsed.data;
      const base = { orgId: s.metadata.org_id || null, customerId: s.customer, subscriptionId: s.id };
      if (evt.type === "customer.subscription.deleted")
        return {
          ...base,
          patch: { plan: "trial", billing_status: "canceled" },
          summary: "Subscription ended: the workspace is back on free trial limits",
          action: "billing.canceled",
        };
      const status = statusFromStripe(s.status);
      const metaPlan = s.metadata.plan && isPlanId(s.metadata.plan) ? s.metadata.plan : null;
      const plan = planForPrice(s.items?.data[0]?.price?.id, env) ?? metaPlan;
      const patch: OrgBillingPatch = { billing_subscription_id: s.id };
      if (status) patch.billing_status = status;
      if (plan) patch.plan = plan;
      if (s.customer) patch.billing_customer_id = s.customer;
      return {
        ...base,
        patch,
        summary: `Subscription updated: ${plan ? planById(plan)!.name : "plan unchanged"}, ${status ? STATUS_WORDS[status] : "status unchanged"}`,
        action: "billing.updated",
      };
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Stripe API (form encoded, server only)
// ---------------------------------------------------------------------------

export type StripeResult = { ok: true; url: string } | { ok: false; error: string };

async function stripePost(path: string, form: URLSearchParams, env: Env): Promise<StripeResult> {
  const key = env.STRIPE_SECRET_KEY;
  if (!key) return { ok: false, error: BILLING_OFF_MESSAGE };
  let res: Response;
  try {
    res = await fetch(`https://api.stripe.com/v1/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      cache: "no-store",
    });
  } catch {
    return { ok: false, error: "Could not reach the payment provider. Try again in a minute." };
  }
  const body = z.object({ url: z.url() }).safeParse(await res.json().catch(() => null));
  const url = body.success ? body.data.url : null;
  if (!res.ok || !url) {
    console.error(`stripe ${path} failed with status ${res.status}`);
    return { ok: false, error: "The payment page could not be opened. Try again in a minute." };
  }
  return { ok: true, url };
}

export function checkoutForm(input: {
  orgId: string;
  plan: PlanId;
  priceId: string;
  sites: number;
  customerId: string | null;
  email: string | null;
  returnUrl: string;
}): URLSearchParams {
  const f = new URLSearchParams();
  f.set("mode", "subscription");
  f.set("client_reference_id", input.orgId);
  f.set("line_items[0][price]", input.priceId);
  f.set("line_items[0][quantity]", String(Math.max(1, input.sites)));
  f.set("success_url", `${input.returnUrl}?checkout=done`);
  f.set("cancel_url", `${input.returnUrl}?checkout=cancelled`);
  f.set("metadata[org_id]", input.orgId);
  f.set("metadata[plan]", input.plan);
  f.set("subscription_data[metadata][org_id]", input.orgId);
  f.set("subscription_data[metadata][plan]", input.plan);
  if (input.customerId) f.set("customer", input.customerId);
  else if (input.email) f.set("customer_email", input.email);
  return f;
}

export function createCheckoutSession(
  input: Parameters<typeof checkoutForm>[0],
  env: Env = process.env,
): Promise<StripeResult> {
  return stripePost("checkout/sessions", checkoutForm(input), env);
}

export function createPortalSession(
  customerId: string,
  returnUrl: string,
  env: Env = process.env,
): Promise<StripeResult> {
  const f = new URLSearchParams({ customer: customerId, return_url: returnUrl });
  return stripePost("billing_portal/sessions", f, env);
}

// ---------------------------------------------------------------------------
// Org level pages (billing, white label): the signed in member's org, read through RLS
// ---------------------------------------------------------------------------

export interface OrgContext {
  userId: string;
  email: string | null;
  role: Role;
  org: {
    id: string;
    name: string;
    slug: string;
    plan: OrgPlan;
    white_label: Record<string, unknown>;
    billing_status: BillingStatus;
    trial_ends_at: string | null;
    billing_customer_id: string | null;
    billing_subscription_id: string | null;
  };
  sites: { id: string; name: string; domain: string; language: string }[];
}

export async function requireOrg(orgSlug: string): Promise<OrgContext> {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect("/sign-in");
  const { data: org } = await sb
    .from("orgs")
    .select(
      "id, name, slug, plan, white_label, billing_status, trial_ends_at, billing_customer_id, billing_subscription_id",
    )
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();
  const [{ data: member }, { data: sites }] = await Promise.all([
    sb.from("org_members").select("role").eq("org_id", org.id).eq("user_id", auth.user.id).maybeSingle(),
    sb.from("sites").select("id, name, domain, language").eq("org_id", org.id).order("created_at"),
  ]);
  if (!member) notFound();
  return {
    userId: auth.user.id,
    email: auth.user.email ?? null,
    role: member.role as Role,
    org: org as OrgContext["org"],
    sites: sites ?? [],
  };
}

/**
 * Brand for an org (agency white label or our defaults), for the top bar, reports and approval pages.
 * Reads through RLS by default; pass a service role client only from code that already checked access
 * (report jobs, public approval links).
 */
export async function whiteLabelFor(orgId: string, sb?: SupabaseClient): Promise<WhiteLabel> {
  const client = sb ?? (await supabaseServer());
  const { data } = await client.from("orgs").select("plan, white_label").eq("id", orgId).maybeSingle();
  return data ? resolveWhiteLabel(String(data.plan), data.white_label) : WHITE_LABEL_DEFAULT;
}
