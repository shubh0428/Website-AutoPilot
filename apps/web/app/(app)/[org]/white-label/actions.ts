"use server";
import { revalidatePath } from "next/cache";
import { canAdmin } from "@/lib/auth";
import { requireOrg } from "@/lib/billing";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { parseWhiteLabelInput, type WhiteLabelField } from "@/lib/white-label";

export type WhiteLabelResult = { ok: true } | { ok: false; error: string; field?: WhiteLabelField };

const FAILED = "The white label settings could not be saved. Try again.";

export async function saveWhiteLabel(
  orgSlug: string,
  input: Record<WhiteLabelField, string>,
): Promise<WhiteLabelResult> {
  const ctx = await requireOrg(orgSlug);
  if (!canAdmin(ctx.role)) return { ok: false, error: "Only owners and admins can change the white label." };
  if (ctx.org.plan !== "agency") return { ok: false, error: "White label is part of the Agency plan." };
  const parsed = parseWhiteLabelInput({
    name: String(input.name ?? ""),
    logoUrl: String(input.logoUrl ?? ""),
    accent: String(input.accent ?? ""),
    domain: String(input.domain ?? ""),
  });
  if (!parsed.ok) return parsed;

  // RLS and the orgs trigger let only owners and admins of agency orgs change white_label.
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("orgs")
    .update({ white_label: parsed.value })
    .eq("id", ctx.org.id)
    .select("id");
  if (error || !data?.length) return { ok: false, error: FAILED };

  // Users cannot write the audit log directly; the change above already passed the role checks.
  await supabaseAdmin()
    .from("audit_log")
    .insert({
      org_id: ctx.org.id,
      actor: ctx.userId,
      action: "white_label.updated",
      target: ctx.org.id,
      reason: `Brand set to ${parsed.value.name}`,
    });
  revalidatePath(`/${ctx.org.slug}/white-label`);
  return { ok: true };
}
