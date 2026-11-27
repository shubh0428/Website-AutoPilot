// Email (Resend) and WhatsApp (Meta Cloud API) delivery for reports, approval requests and approved
// outreach (spec sections 15, 16, 18). Nothing leaves while MESSAGING_MOCK=1 or the provider key is missing:
// the message stays approved and the reason is reported. Recipients are resolved at send time and never stored.
import { createHash } from "node:crypto";

import type { Fetch } from "../search/google-auth";
let fetchImpl: Fetch = fetch;
/** Test seam for the provider HTTP calls. */
export function setMessagingFetch(f: Fetch) {
  fetchImpl = f;
}

export const hashContact = (s: string) => createHash("sha256").update(s.trim().toLowerCase()).digest("hex");
export function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  return `${user.charAt(0)}***@${domain}`;
}
export function maskPhone(phone: string): string {
  const d = phone.replace(/\D/g, "");
  return `***${d.slice(-3)}`;
}

export interface Delivery {
  channel: "email" | "whatsapp";
  to: string; // resolved at send time, never written to the database
  subject?: string;
  body: string;
}

export type DeliveryResult = { ok: true; providerRef: string } | { ok: false; reasonPlain: string };

export async function deliver(d: Delivery): Promise<DeliveryResult> {
  if (["1", "true", "yes"].includes((process.env.MESSAGING_MOCK ?? "").toLowerCase()))
    return { ok: false, reasonPlain: "Message delivery is switched off (test mode)." };
  if (d.channel === "email") {
    const key = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM;
    if (!key || !from)
      return { ok: false, reasonPlain: "Email delivery needs a Resend key and sender address." };
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [d.to], subject: d.subject ?? "Autopilot Core", text: d.body }),
    });
    if (!res.ok) return { ok: false, reasonPlain: `The email provider answered ${res.status}.` };
    return { ok: true, providerRef: String(((await res.json()) as { id?: string }).id ?? "") };
  }
  const token = process.env.WHATSAPP_TOKEN;
  const fromId = process.env.WHATSAPP_FROM; // phone number id in the Meta Cloud API
  if (!token || !fromId)
    return { ok: false, reasonPlain: "WhatsApp delivery needs a WhatsApp Business token and number." };
  const res = await fetchImpl(`https://graph.facebook.com/v21.0/${fromId}/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: d.to.replace(/\D/g, ""),
      type: "text",
      text: { body: d.body.slice(0, 4000) },
    }),
  });
  if (!res.ok) return { ok: false, reasonPlain: `WhatsApp answered ${res.status}.` };
  return {
    ok: true,
    providerRef: String(((await res.json()) as { messages?: { id: string }[] }).messages?.[0]?.id ?? ""),
  };
}
