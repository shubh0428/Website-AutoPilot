// deliver (P9): sends one message. Reports and approval requests go to the org's own members (their address
// is looked up at send time); outreach and review requests leave only after approval. Without provider keys
// the message stays where it is and Conductor says why.
import { createHash, randomBytes } from "node:crypto";
import { deliver } from "@autopilot/connectors";
import type { JobContext } from "../runtime/context";
import { memberFor } from "../ship/messaging";

const SYSTEM_PURPOSES = new Set(["report", "approval"]);

export async function deliverGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("deliver needs a site");
  const id = (ctx.msg.input as { message_id?: string }).message_id;
  const { data: m } = await db
    .from("messages")
    .select("*")
    .eq("id", id ?? "")
    .eq("site_id", site.id)
    .maybeSingle();
  if (!m) return { skipped: "message not found" };
  if (m.status === "sent") return { skipped: "already sent" };
  if (!SYSTEM_PURPOSES.has(m.purpose)) {
    // Outreach is sent by the client from their own mailbox; review requests leave from the CRM webhook at
    // deal time (the contact is never stored). Approval hands them back; the worker does not send them.
    return { skipped: "sent by the client or by the CRM flow" };
  }
  const member = m.channel === "email" && m.to_hash ? await memberFor(db, site.orgId, m.to_hash) : null;
  if (!member) {
    await db.from("messages").update({ status: "failed" }).eq("id", m.id);
    return { failed: "recipient is no longer a member" };
  }
  let body: string = m.body;
  if (m.purpose === "approval") {
    const { data: approval } = await db
      .from("approvals")
      .select("id, status")
      .eq("fix_id", m.fix_id)
      .eq("status", "pending")
      .maybeSingle();
    if (!approval) {
      await db.from("messages").update({ status: "failed" }).eq("id", m.id);
      return { skipped: "already decided" };
    }
    // One click link: only the hash of the token is stored; the token itself exists only in the sent email.
    const token = randomBytes(24).toString("base64url");
    await db.from("approval_links").insert({
      site_id: site.id,
      approval_id: approval.id,
      user_id: member.userId,
      token_sha256: createHash("sha256").update(token).digest("hex"),
    });
    body = body.replace("{link}", `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/approve/${token}`);
  }
  const r = await deliver({ channel: m.channel, to: member.email, subject: m.subject ?? undefined, body });
  if (!r.ok) {
    await e.status("Conductor", "blocked", r.reasonPlain, {
      blockedBy: m.channel === "email" ? "email" : "whatsapp",
    });
    return { held: r.reasonPlain };
  }
  await db
    .from("messages")
    .update({ status: "sent", sent_at: new Date().toISOString(), provider_ref: r.providerRef })
    .eq("id", m.id);
  await e.emit(
    "Conductor",
    "tool_call",
    `${m.purpose === "report" ? "Weekly report" : "Approval request"} sent to ${m.to_label ?? "a team member"}`,
  );
  return { sent: true };
}
