"use server";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export type ActionResult = { ok: true } | { ok: false; error: string };

const PAGE = "/[org]/sites/[siteId]/content";
const DENIED = "Only owners and admins can change the content plan.";

/** Adds an idea to the content calendar. Scribe picks up approved ideas, never raw ones. */
export async function suggestTopic(
  siteId: string,
  input: { topic: string; targetQuery: string },
): Promise<ActionResult> {
  const topic = input.topic.trim();
  if (topic.length < 4)
    return { ok: false, error: "Write the topic as a short title, like Kitchen planning guide." };
  if (topic.length > 200) return { ok: false, error: "Keep the topic under 200 characters." };
  const sb = await supabaseServer();
  const { error } = await sb.from("content_calendar").insert({
    site_id: siteId,
    topic,
    target_query: input.targetQuery.trim() || null,
    status: "idea",
  });
  if (error) {
    if (error.code === "42501") return { ok: false, error: DENIED };
    return { ok: false, error: "The topic could not be saved. Try again." };
  }
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/** Moves an idea to approved so Scribe can start drafting it. */
export async function approveTopic(siteId: string, id: string): Promise<ActionResult> {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("content_calendar")
    .update({ status: "approved" })
    .eq("id", id)
    .eq("site_id", siteId)
    .eq("status", "idea")
    .select("id");
  if (error) return { ok: false, error: "The topic could not be approved. Try again." };
  if (!data?.length) return { ok: false, error: `${DENIED} If it was already approved, refresh the page.` };
  revalidatePath(PAGE, "page");
  return { ok: true };
}
