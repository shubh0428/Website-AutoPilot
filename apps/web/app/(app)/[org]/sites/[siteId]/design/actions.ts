"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canAdmin, requireSite } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { NOT_QUITE_IDS, isOptionLabel, mixTag, type OptionLabel } from "@/components/design/types";

export type DesignResult = { ok: true } | { ok: false; error: string };

const PAGE = "/[org]/sites/[siteId]/design";
const ADMINS_ONLY = "Only owners and admins can do this.";
const NOT_ON_THIS_SITE = "That design belongs to another site.";

/** Plain sentences for the usual database and queue failures. */
function plainError(message: string, fallback: string): string {
  if (message.includes("kill switch")) return "Autopilot is paused for this site. Turn it back on first.";
  if (message.includes("not allowed")) return "Your role cannot do that on this site.";
  if (message.includes("unknown job type"))
    return "The design team is not ready to take briefs on this site yet. We have not started a run.";
  return fallback;
}

/** The brand kit is approved, so from now on designs may be built on it. */
export async function approveBrandKit(siteId: string): Promise<DesignResult> {
  const sb = await supabaseServer();
  const now = new Date().toISOString();
  const { data, error } = await sb
    .from("design_brand_kits")
    .update({ approved: true, approved_at: now, updated_at: now })
    .eq("site_id", siteId)
    .select("id");
  if (error)
    return { ok: false, error: plainError(error.message, "Your brand kit could not be saved. Try again.") };
  if (!data?.length) return { ok: false, error: `Your brand kit could not be approved. ${ADMINS_ONLY}` };
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/** "Pick this": the client has chosen this version of the page. */
export async function pickDesign(siteId: string, recommendationId: string): Promise<DesignResult> {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("design_recommendations")
    .update({ status: "picked", updated_at: new Date().toISOString() })
    .eq("id", recommendationId)
    .eq("site_id", siteId)
    .select("id");
  if (error)
    return { ok: false, error: plainError(error.message, "Your choice could not be saved. Try again.") };
  if (!data?.length) return { ok: false, error: `That design could not be picked. ${ADMINS_ONLY}` };

  // Builder turns the chosen design into a pull request with a preview, then asks for approval.
  // Nothing goes live from here: the only thing that publishes it is the approval popup.
  const { error: queueError } = await sb.rpc("request_job", {
    _site: siteId,
    _job_type: "design_build",
    _input: { recommendationId },
    _idempotency_key: `design-build-${recommendationId}`,
  });
  if (queueError)
    return {
      ok: false,
      error: plainError(
        queueError.message,
        "Your choice was saved, but the design team could not be started. Try again shortly.",
      ),
    };
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/**
 * "Not quite": what is off goes in as feedback and the option is marked, so the design team knows to
 * build a new set. The rebuild itself happens in the worker, not here.
 */
export async function sendNotQuite(
  siteId: string,
  recommendationId: string,
  reasons: string[],
  note: string,
): Promise<DesignResult> {
  const tags = [...new Set(reasons)].filter((r) => NOT_QUITE_IDS.includes(r));
  const clean = note.trim().slice(0, 500);
  if (!tags.length && !clean)
    return { ok: false, error: "Tick what is off, or write a note, so we know what to change." };

  const sb = await supabaseServer();
  const { data: rec } = await sb
    .from("design_recommendations")
    .select("id")
    .eq("id", recommendationId)
    .eq("site_id", siteId)
    .maybeSingle();
  if (!rec) return { ok: false, error: NOT_ON_THIS_SITE };

  const { error } = await sb.from("design_feedback").insert({
    site_id: siteId,
    recommendation_id: recommendationId,
    verdict: "disliked",
    reasons: tags,
    note: clean || null,
  });
  if (error)
    return { ok: false, error: plainError(error.message, `Your notes could not be saved. ${ADMINS_ONLY}`) };

  await sb
    .from("design_recommendations")
    .update({ status: "not_quite", updated_at: new Date().toISOString() })
    .eq("id", recommendationId)
    .eq("site_id", siteId);
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/**
 * "Mix": one section at a time, which version the client wants. Stored as a feedback row against the
 * option they chose most of, with one tag per section so the design team can read the mix back.
 */
export async function saveMix(
  siteId: string,
  pageType: string,
  choices: { sectionType: string; label: string }[],
): Promise<DesignResult> {
  const picked: { sectionType: string; label: OptionLabel }[] = [];
  for (const choice of choices) {
    const sectionType = choice.sectionType.trim().slice(0, 80);
    if (sectionType && isOptionLabel(choice.label)) picked.push({ sectionType, label: choice.label });
  }
  if (!picked.length) return { ok: false, error: "Choose a version for at least one part of the page." };

  const sb = await supabaseServer();
  const { data: rows } = await sb
    .from("design_recommendations")
    .select("id, run_id, option_label, created_at")
    .eq("site_id", siteId)
    .eq("page_type", pageType)
    .in("status", ["shown", "picked", "not_quite", "built"])
    .order("created_at", { ascending: false })
    .limit(12);
  const newest = (rows ?? [])[0];
  if (!newest) return { ok: false, error: NOT_ON_THIS_SITE };
  const latest = (rows ?? []).filter((r) => (newest.run_id ? r.run_id === newest.run_id : true)).slice(0, 3);

  // The row is filed against whichever option most of the mix comes from, so the team starts there.
  const counts = new Map<string, number>();
  for (const { label } of picked) counts.set(label, (counts.get(label) ?? 0) + 1);
  const base =
    latest
      .map((r) => ({ id: r.id as string, count: counts.get(r.option_label as string) ?? 0 }))
      .sort((a, b) => b.count - a.count)[0] ?? null;
  if (!base) return { ok: false, error: NOT_ON_THIS_SITE };

  const { error } = await sb.from("design_feedback").insert({
    site_id: siteId,
    recommendation_id: base.id,
    verdict: "mixed",
    reasons: picked.map((p) => mixTag(p.sectionType, p.label)),
  });
  if (error)
    return { ok: false, error: plainError(error.message, `Your mix could not be saved. ${ADMINS_ONLY}`) };
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/**
 * The brief chat's model call. Another agent wires this to the brief model (DESIGN_MODEL_CHAT) so it
 * can ask a follow up in the client's own words. Until then the chat asks the written questions,
 * which collect the same brief.
 */
export async function draftBriefFollowUp(
  _siteId: string,
  _answers: { question: string; answer: string }[],
): Promise<{ question: string | null }> {
  return { question: null };
}

/** Sends the brief to the design team: Muse reads the brand first, then the pages are designed. */
export async function startDesignBrief(
  siteId: string,
  answers: { question: string; answer: string }[],
): Promise<DesignResult> {
  const brief = answers
    .map((a) => ({ question: a.question.slice(0, 200), answer: a.answer.trim().slice(0, 1000) }))
    .filter((a) => a.answer);
  if (!brief.length) return { ok: false, error: "Answer at least one question before you send the brief." };

  const sb = await supabaseServer();
  const { error } = await sb.rpc("request_job", {
    _site: siteId,
    _job_type: "design_brand",
    _input: { brief },
  });
  if (error)
    return { ok: false, error: plainError(error.message, "Your brief could not be sent. Try again.") };
  revalidatePath(PAGE, "page");
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------
// The site owner's image generation key
// ---------------------------------------------------------------------------------------------------------

/** Loose enough for any provider key, tight enough to reject a space bar and a pasted sentence. */
const imageKeySchema = z
  .string()
  .trim()
  .min(20, "That does not look like a key. Paste the whole key from Google AI Studio.")
  .max(500, "That is longer than a key. Paste only the key itself.")
  .refine((s) => !/\s/.test(s), "A key has no spaces in it. Paste only the key itself.");

/**
 * Saves the owner's image generation key in Supabase Vault, the same place every other client key
 * is kept. The connection row holds the vault id and the last four characters only, so the key is
 * never read back by a browser, never returned here and never logged.
 */
export async function saveImageKey(org: string, siteId: string, key: string): Promise<DesignResult> {
  const ctx = await requireSite(org, siteId);
  if (!canAdmin(ctx.role)) return { ok: false, error: ADMINS_ONLY };

  const parsed = imageKeySchema.safeParse(key);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the key." };
  const secret = parsed.data;

  const admin = supabaseAdmin();
  const { data: vaultId, error: vaultError } = await admin.rpc("store_secret", {
    _name: `site_${siteId}_image_gen`,
    _secret: secret,
    _description: `Image generation key for site ${siteId}`,
  });
  if (vaultError || typeof vaultId !== "string")
    return { ok: false, error: "The key could not be stored in the vault. Try again." };

  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("connections")
    .upsert(
      {
        site_id: siteId,
        type: "image_gen",
        status: "connected",
        vault_secret_id: vaultId,
        meta: { provider: "gemini", last4: secret.slice(-4) },
        last_checked_at: new Date().toISOString(),
      },
      { onConflict: "site_id,type" },
    )
    .select("id");
  if (error) return { ok: false, error: plainError(error.message, "The key could not be saved. Try again.") };
  if (!data?.length) return { ok: false, error: `The key could not be saved. ${ADMINS_ONLY}` };
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/** Removes the saved key, so no more pictures are generated until a new one is pasted in. */
export async function clearImageKey(org: string, siteId: string): Promise<DesignResult> {
  const ctx = await requireSite(org, siteId);
  if (!canAdmin(ctx.role)) return { ok: false, error: ADMINS_ONLY };

  const sb = await supabaseServer();
  const { error } = await sb.from("connections").delete().eq("site_id", siteId).eq("type", "image_gen");
  if (error)
    return { ok: false, error: plainError(error.message, "The key could not be removed. Try again.") };
  revalidatePath(PAGE, "page");
  return { ok: true };
}
