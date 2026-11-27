import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("./supabase/server", () => ({ supabaseServer: vi.fn() }));

import {
  checkoutForm,
  mapStripeEvent,
  parseStripeEvent,
  signStripePayload,
  statusFromStripe,
  verifyStripeSignature,
  type StripeEvent,
} from "./billing";

const SECRET = "whsec_test_secret";
const NOW = 1_800_000_000;
const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: {} } });
const header = (t: number, secret = SECRET, body = payload) =>
  `t=${t},v1=${signStripePayload(body, secret, t)}`;

describe("verifyStripeSignature", () => {
  it("accepts a fresh signature made with the webhook secret", () => {
    expect(verifyStripeSignature(payload, header(NOW), SECRET, NOW)).toBe(true);
  });

  it("accepts when any of several v1 signatures matches (secret rotation)", () => {
    const h = `t=${NOW},v1=${"0".repeat(64)},v1=${signStripePayload(payload, SECRET, NOW)},v0=abc`;
    expect(verifyStripeSignature(payload, h, SECRET, NOW)).toBe(true);
  });

  it("rejects a signature made with another secret", () => {
    expect(verifyStripeSignature(payload, header(NOW, "whsec_other"), SECRET, NOW)).toBe(false);
  });

  it("rejects a changed payload", () => {
    expect(verifyStripeSignature(`${payload} `, header(NOW), SECRET, NOW)).toBe(false);
  });

  it("allows 5 minutes of clock drift and no more", () => {
    expect(verifyStripeSignature(payload, header(NOW - 300), SECRET, NOW)).toBe(true);
    expect(verifyStripeSignature(payload, header(NOW - 301), SECRET, NOW)).toBe(false);
    expect(verifyStripeSignature(payload, header(NOW + 301), SECRET, NOW)).toBe(false);
  });

  it("rejects missing or malformed headers and a missing secret", () => {
    expect(verifyStripeSignature(payload, null, SECRET, NOW)).toBe(false);
    expect(verifyStripeSignature(payload, "", SECRET, NOW)).toBe(false);
    expect(verifyStripeSignature(payload, `v1=${signStripePayload(payload, SECRET, NOW)}`, SECRET, NOW)).toBe(
      false,
    );
    expect(verifyStripeSignature(payload, `t=${NOW},v1=nothex`, SECRET, NOW)).toBe(false);
    expect(verifyStripeSignature(payload, header(NOW), "", NOW)).toBe(false);
  });
});

describe("parseStripeEvent", () => {
  it("parses an event and refuses other JSON", () => {
    expect(parseStripeEvent(payload)?.id).toBe("evt_1");
    expect(parseStripeEvent("{}")).toBeNull();
    expect(parseStripeEvent("not json")).toBeNull();
  });
});

const env = { STRIPE_PRICE_GROWTH: "price_growth", STRIPE_PRICE_AGENCY: "price_agency" };
const event = (type: string, object: Record<string, unknown>): StripeEvent => ({
  id: "evt_x",
  type,
  data: { object },
});

describe("mapStripeEvent", () => {
  it("checkout completed activates the chosen plan and stores the Stripe ids", () => {
    const m = mapStripeEvent(
      event("checkout.session.completed", {
        mode: "subscription",
        client_reference_id: "org-1",
        customer: "cus_1",
        subscription: { id: "sub_1" },
        metadata: { org_id: "org-1", plan: "growth" },
      }),
      env,
    );
    expect(m).toMatchObject({
      orgId: "org-1",
      customerId: "cus_1",
      subscriptionId: "sub_1",
      action: "billing.checkout",
      patch: {
        plan: "growth",
        billing_status: "active",
        billing_customer_id: "cus_1",
        billing_subscription_id: "sub_1",
      },
    });
  });

  it("checkout falls back to metadata for the org and ignores one off payments", () => {
    const m = mapStripeEvent(
      event("checkout.session.completed", {
        mode: "subscription",
        metadata: { org_id: "org-2", plan: "nope" },
      }),
      env,
    );
    expect(m?.orgId).toBe("org-2");
    expect(m?.patch.plan).toBeUndefined();
    expect(mapStripeEvent(event("checkout.session.completed", { mode: "payment" }), env)).toBeNull();
  });

  it("subscription updated takes the plan from the price id and maps the status", () => {
    const m = mapStripeEvent(
      event("customer.subscription.updated", {
        id: "sub_1",
        status: "past_due",
        customer: "cus_1",
        metadata: { org_id: "org-1", plan: "growth" },
        items: { data: [{ price: { id: "price_agency" } }] },
      }),
      env,
    );
    expect(m).toMatchObject({
      orgId: "org-1",
      subscriptionId: "sub_1",
      action: "billing.updated",
      patch: {
        plan: "agency",
        billing_status: "past_due",
        billing_subscription_id: "sub_1",
        billing_customer_id: "cus_1",
      },
    });
  });

  it("subscription updated with an unknown price keeps the metadata plan", () => {
    const m = mapStripeEvent(
      event("customer.subscription.updated", {
        id: "sub_1",
        status: "trialing",
        metadata: { plan: "growth" },
        items: { data: [{ price: { id: "price_unknown" } }] },
      }),
      env,
    );
    expect(m?.orgId).toBeNull();
    expect(m?.patch).toMatchObject({ plan: "growth", billing_status: "trial" });
  });

  it("subscription deleted cancels and returns the org to trial limits", () => {
    const m = mapStripeEvent(
      event("customer.subscription.deleted", {
        id: "sub_1",
        customer: "cus_1",
        status: "canceled",
        metadata: {},
      }),
      env,
    );
    expect(m).toMatchObject({
      subscriptionId: "sub_1",
      customerId: "cus_1",
      action: "billing.canceled",
      patch: { plan: "trial", billing_status: "canceled" },
    });
  });

  it("ignores other event types and malformed objects", () => {
    expect(mapStripeEvent(event("invoice.paid", { id: "in_1" }), env)).toBeNull();
    expect(mapStripeEvent(event("customer.subscription.updated", { status: "active" }), env)).toBeNull();
  });

  it("maps every Stripe subscription status", () => {
    expect(statusFromStripe("active")).toBe("active");
    expect(statusFromStripe("trialing")).toBe("trial");
    for (const s of ["past_due", "unpaid", "incomplete", "paused"])
      expect(statusFromStripe(s)).toBe("past_due");
    for (const s of ["canceled", "incomplete_expired"]) expect(statusFromStripe(s)).toBe("canceled");
    expect(statusFromStripe("something_new")).toBeNull();
  });
});

describe("checkoutForm", () => {
  it("bills per site and carries the org on the session and the subscription", () => {
    const f = checkoutForm({
      orgId: "org-1",
      plan: "scale",
      priceId: "price_scale",
      sites: 3,
      customerId: null,
      email: "owner@example.com",
      returnUrl: "https://app.example.com/acme/billing",
    });
    expect(f.get("mode")).toBe("subscription");
    expect(f.get("line_items[0][quantity]")).toBe("3");
    expect(f.get("client_reference_id")).toBe("org-1");
    expect(f.get("subscription_data[metadata][org_id]")).toBe("org-1");
    expect(f.get("subscription_data[metadata][plan]")).toBe("scale");
    expect(f.get("customer_email")).toBe("owner@example.com");
    expect(f.get("success_url")).toBe("https://app.example.com/acme/billing?checkout=done");
  });

  it("charges at least one site and reuses an existing customer", () => {
    const f = checkoutForm({
      orgId: "org-1",
      plan: "starter",
      priceId: "price_starter",
      sites: 0,
      customerId: "cus_1",
      email: "owner@example.com",
      returnUrl: "https://app.example.com/acme/billing",
    });
    expect(f.get("line_items[0][quantity]")).toBe("1");
    expect(f.get("customer")).toBe("cus_1");
    expect(f.has("customer_email")).toBe(false);
  });
});
