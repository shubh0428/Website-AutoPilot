"use server";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { ISSUE_STATUSES, type IssueStatus } from "@/components/issues/meta";

const Updates = z
  .array(z.object({ id: z.uuid(), status: z.enum(ISSUE_STATUSES) }))
  .min(1)
  .max(500);

/**
 * Sets issue statuses (bulk "won't fix", "reopen" and their undo). RLS lets only owners and
 * admins update issues, so a viewer's request changes nothing and gets a plain error back.
 */
export async function updateIssueStatuses(
  siteId: string,
  updates: { id: string; status: IssueStatus }[],
): Promise<{ ok: boolean; error?: string }> {
  const parsed = Updates.safeParse(updates);
  if (!parsed.success || !z.uuid().safeParse(siteId).success)
    return { ok: false, error: "That change was not valid. Reload the page and try again." };

  const byStatus = new Map<IssueStatus, string[]>();
  for (const u of parsed.data) byStatus.set(u.status, [...(byStatus.get(u.status) ?? []), u.id]);

  const sb = await supabaseServer();
  let changed = 0;
  for (const [status, ids] of byStatus) {
    const { data, error } = await sb
      .from("issues")
      .update({ status })
      .eq("site_id", siteId)
      .in("id", ids)
      .select("id");
    if (error) return { ok: false, error: "The issues could not be updated. Try again." };
    changed += data?.length ?? 0;
  }
  if (changed === 0) return { ok: false, error: "Only owners and admins can change issues on this site." };
  if (changed < parsed.data.length)
    return { ok: false, error: "Some issues could not be changed. Reload the page to see their status." };
  return { ok: true };
}
