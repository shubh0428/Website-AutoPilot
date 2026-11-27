// Approval requests by email (spec section 10 step 7: "approval queue, WhatsApp/email link"). One message per
// approver; the one click link is created at send time (deliver graph) so no usable token is ever stored.
import { hashContact } from "@autopilot/connectors";
import type { JobContext } from "../runtime/context";

const mask = (email: string) => `${email.charAt(0)}***@${email.split("@")[1] ?? ""}`;

export async function notifyApprovers(
  ctx: JobContext,
  fixId: string,
  titlePlain: string,
  tierLabel: string,
): Promise<number> {
  const { db, site } = ctx;
  if (!site) return 0;
  const { data: members } = await db
    .from("org_members")
    .select("user_id")
    .eq("org_id", site.orgId)
    .in("role", ["owner", "admin", "approver"]);
  let n = 0;
  for (const m of members ?? []) {
    const { data } = await db.auth.admin.getUserById(m.user_id);
    const email = data.user?.email;
    if (!email) continue;
    const { data: msg } = await db
      .from("messages")
      .insert({
        site_id: site.id,
        channel: "email",
        purpose: "approval",
        to_hash: hashContact(email),
        to_label: mask(email),
        subject: `Approval needed: ${titlePlain}`,
        body: `${site.domain}: ${titlePlain}\nRisk tier: ${tierLabel}.\nApprove or reject with one click: {link}\nThe link works once and expires in 7 days.`,
        status: "approved",
        fix_id: fixId,
      })
      .select("id")
      .single();
    if (msg) {
      await db.rpc("request_job", {
        _site: site.id,
        _job_type: "deliver",
        _input: { message_id: msg.id },
        _idempotency_key: `deliver-${msg.id}`,
      });
      n++;
    }
  }
  return n;
}
