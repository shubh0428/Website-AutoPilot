// Worker side of messaging: resolve our own users' email addresses at send time (never stored).
import type { Db } from "@autopilot/core";
import { hashContact } from "@autopilot/connectors";

/** The org member whose email hash matches (our own users only, never client contacts). */
export async function memberFor(
  db: Db,
  orgId: string,
  toHash: string,
): Promise<{ email: string; userId: string } | null> {
  const { data: members } = await db.from("org_members").select("user_id").eq("org_id", orgId);
  for (const m of members ?? []) {
    const { data } = await db.auth.admin.getUserById(m.user_id);
    const email = data.user?.email;
    if (email && hashContact(email) === toHash) return { email, userId: m.user_id };
  }
  return null;
}
