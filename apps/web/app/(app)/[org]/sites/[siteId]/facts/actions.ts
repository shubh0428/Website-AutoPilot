"use server";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";
import { factKey } from "@/components/facts/fact-format";

export type ActionResult = { ok: true } | { ok: false; error: string };

const PAGE = "/[org]/sites/[siteId]/facts";
const DENIED = "Only owners and admins can change facts.";

async function session() {
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  return { sb, uid: data.user?.id ?? null };
}

/** Edits a fact's value or its confirmed flag. RLS limits this to owners and admins. */
export async function updateFact(
  siteId: string,
  factId: string,
  patch: { value?: string; confirmed?: boolean },
): Promise<ActionResult> {
  const { sb, uid } = await session();
  if (!uid) return { ok: false, error: "Your session ended. Sign in again." };
  const row: Record<string, unknown> = {};
  if (patch.value !== undefined) {
    const text = patch.value.trim();
    if (!text) return { ok: false, error: "A fact needs a value." };
    const { data: current } = await sb
      .from("facts")
      .select("value")
      .eq("id", factId)
      .eq("site_id", siteId)
      .maybeSingle();
    if (!current) return { ok: false, error: "That fact no longer exists. Refresh the page." };
    // Numbers stay numbers so agents can compare them; everything else is stored as typed.
    row.value = typeof current.value === "number" && /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
    row.valid_from = new Date().toISOString();
  }
  if (patch.confirmed !== undefined) {
    row.confirmed = patch.confirmed;
    row.confirmed_by = patch.confirmed ? uid : null;
    row.confirmed_at = patch.confirmed ? new Date().toISOString() : null;
  }
  const { data, error } = await sb
    .from("facts")
    .update(row)
    .eq("id", factId)
    .eq("site_id", siteId)
    .select("id");
  if (error) return { ok: false, error: "The fact could not be saved. Try again." };
  if (!data?.length) return { ok: false, error: DENIED };
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/** Adds a fact typed in by the owner. Facts an owner types in are confirmed straight away. */
export async function addFact(
  siteId: string,
  input: { label: string; value: string; sourceUrl: string },
): Promise<ActionResult> {
  const { sb, uid } = await session();
  if (!uid) return { ok: false, error: "Your session ended. Sign in again." };
  const key = factKey(input.label);
  if (!key) return { ok: false, error: "Give the fact a name, like Opening hours." };
  if (!input.value.trim()) return { ok: false, error: "A fact needs a value." };
  let source: string | null = null;
  if (input.sourceUrl.trim()) {
    try {
      const u = new URL(input.sourceUrl.trim());
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
      source = u.toString();
    } catch {
      return {
        ok: false,
        error: "The source link must be a full web address, like https://example.com/about.",
      };
    }
  }
  const { error } = await sb.from("facts").insert({
    site_id: siteId,
    key,
    value: input.value.trim(),
    source_url: source,
    confirmed: true,
    confirmed_by: uid,
    confirmed_at: new Date().toISOString(),
  });
  if (error) {
    if (error.code === "23505")
      return { ok: false, error: "A fact with that name already exists. Edit it instead." };
    if (error.code === "42501") return { ok: false, error: DENIED };
    return { ok: false, error: "The fact could not be added. Try again." };
  }
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/** Picks one of the conflicting values: writes it to the registry as confirmed and closes the conflict. */
export async function resolveConflict(
  siteId: string,
  conflictId: string,
  index: number,
): Promise<ActionResult> {
  const { sb, uid } = await session();
  if (!uid) return { ok: false, error: "Your session ended. Sign in again." };
  const { data: conflict } = await sb
    .from("fact_conflicts")
    .select("id, key, values, status")
    .eq("id", conflictId)
    .eq("site_id", siteId)
    .maybeSingle();
  if (!conflict) return { ok: false, error: "That conflict no longer exists." };
  if (conflict.status !== "open") return { ok: false, error: "That conflict was already settled." };
  const values = Array.isArray(conflict.values)
    ? (conflict.values as { value: unknown; where_found?: string[] }[])
    : [];
  const picked = values[index];
  if (!picked) return { ok: false, error: "That value is no longer part of the conflict." };

  const { data: updated, error: closeError } = await sb
    .from("fact_conflicts")
    .update({ status: "resolved" })
    .eq("id", conflictId)
    .select("id");
  if (closeError) return { ok: false, error: "The conflict could not be settled. Try again." };
  if (!updated?.length) return { ok: false, error: DENIED };

  const { error } = await sb.from("facts").upsert(
    {
      site_id: siteId,
      key: conflict.key,
      value: picked.value,
      source_url: picked.where_found?.[0] ?? null,
      confirmed: true,
      confirmed_by: uid,
      confirmed_at: new Date().toISOString(),
      valid_from: new Date().toISOString(),
    },
    { onConflict: "site_id,key" },
  );
  if (error) {
    await sb.from("fact_conflicts").update({ status: "open" }).eq("id", conflictId);
    return { ok: false, error: "The fact could not be saved. Try again." };
  }
  revalidatePath(PAGE, "page");
  return { ok: true };
}

export async function setConflictStatus(
  siteId: string,
  conflictId: string,
  status: "open" | "ignored",
): Promise<ActionResult> {
  const { sb, uid } = await session();
  if (!uid) return { ok: false, error: "Your session ended. Sign in again." };
  const { data, error } = await sb
    .from("fact_conflicts")
    .update({ status })
    .eq("id", conflictId)
    .eq("site_id", siteId)
    .select("id");
  if (error) return { ok: false, error: "The conflict could not be updated. Try again." };
  if (!data?.length) return { ok: false, error: DENIED };
  revalidatePath(PAGE, "page");
  return { ok: true };
}
