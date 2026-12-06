"use server";
import { revalidatePath } from "next/cache";
import { supabaseServer } from "@/lib/supabase/server";

export type ActionResult = { ok: true } | { ok: false; error: string };

const PAGE = "/[org]/sites/[siteId]/settings";
const ADMINS_ONLY = "Only owners and admins can change settings.";
const TIERS = ["green", "amber", "red"] as const;
const ROLES = ["admin", "approver", "viewer"] as const;

function done(): ActionResult {
  revalidatePath(PAGE, "page");
  return { ok: true };
}

/** Updates the site row. RLS lets only owners and admins through; zero rows back means denied. */
async function updateSite(
  siteId: string,
  patch: Record<string, unknown>,
  failure: string,
): Promise<ActionResult> {
  const sb = await supabaseServer();
  const { data, error } = await sb.from("sites").update(patch).eq("id", siteId).select("id");
  if (error) return { ok: false, error: failure };
  if (!data?.length) return { ok: false, error: ADMINS_ONLY };
  revalidatePath("/[org]/sites/[siteId]", "layout");
  return { ok: true };
}

export async function setApprovalMode(siteId: string, mode: string): Promise<ActionResult> {
  if (mode !== "strict" && mode !== "standard" && mode !== "trusted")
    return { ok: false, error: "Pick strict, standard or trusted." };
  return updateSite(siteId, { approval_mode: mode }, "The approval mode could not be saved. Try again.");
}

export async function setDailyBudget(siteId: string, usd: number): Promise<ActionResult> {
  if (!Number.isFinite(usd) || usd < 0 || usd > 1000)
    return { ok: false, error: "Set a daily budget between 0 and 1000 US dollars." };
  return updateSite(
    siteId,
    { daily_budget_usd: Math.round(usd * 100) / 100 },
    "The budget could not be saved. Try again.",
  );
}

export async function setAutoMerge(siteId: string, on: boolean): Promise<ActionResult> {
  return updateSite(siteId, { auto_merge: on }, "Auto merge could not be changed. Try again.");
}

/** Per site override of a rule's tier and whether it runs. A null tier means use the default. */
export async function setRuleOverride(
  siteId: string,
  ruleId: string,
  tier: string | null,
  enabled: boolean,
): Promise<ActionResult> {
  if (tier !== null && !(TIERS as readonly string[]).includes(tier))
    return { ok: false, error: "Unknown tier." };
  const sb = await supabaseServer();
  const { data: rule } = await sb.from("rules").select("default_tier").eq("id", ruleId).maybeSingle();
  if (!rule) return { ok: false, error: "That rule does not exist." };
  if (rule.default_tier === "red" && tier !== null && tier !== "red")
    return { ok: false, error: "Red rules always wait for a person. They cannot be lowered." };
  const { error } = await sb
    .from("rule_overrides")
    .upsert({ site_id: siteId, rule_id: ruleId, tier, enabled }, { onConflict: "site_id,rule_id" });
  if (error) {
    if (error.code === "42501") return { ok: false, error: ADMINS_ONLY };
    return { ok: false, error: "The rule could not be saved. Try again." };
  }
  return done();
}

export async function inviteMember(orgId: string, email: string, role: string): Promise<ActionResult> {
  const clean = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) return { ok: false, error: "Enter a full email address." };
  if (!(ROLES as readonly string[]).includes(role))
    return { ok: false, error: "Pick admin, approver or viewer." };
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return { ok: false, error: "Your session ended. Sign in again." };
  const { error } = await sb
    .from("org_invites")
    .insert({ org_id: orgId, email: clean, role, invited_by: auth.user.id });
  if (error) {
    if (error.code === "23505") return { ok: false, error: "That person is already invited." };
    if (error.code === "42501") return { ok: false, error: "Only owners and admins can invite people." };
    return { ok: false, error: "The invite could not be saved. Try again." };
  }
  return done();
}

export async function revokeInvite(orgId: string, inviteId: string): Promise<ActionResult> {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("org_invites")
    .delete()
    .eq("id", inviteId)
    .eq("org_id", orgId)
    .is("accepted_at", null)
    .select("id");
  if (error) return { ok: false, error: "The invite could not be removed. Try again." };
  if (!data?.length) return { ok: false, error: "Only owners and admins can remove invites." };
  return done();
}

/** Owners only. Owner rows and your own row cannot be changed here, so a workspace never loses its owner. */
export async function changeMemberRole(orgId: string, memberId: string, role: string): Promise<ActionResult> {
  if (!(ROLES as readonly string[]).includes(role))
    return { ok: false, error: "Pick admin, approver or viewer." };
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return { ok: false, error: "Your session ended. Sign in again." };
  const { data: me } = await sb
    .from("org_members")
    .select("role")
    .eq("org_id", orgId)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if (me?.role !== "owner") return { ok: false, error: "Only owners can change roles." };
  const { data, error } = await sb
    .from("org_members")
    .update({ role })
    .eq("id", memberId)
    .eq("org_id", orgId)
    .neq("role", "owner")
    .neq("user_id", auth.user.id)
    .select("id");
  if (error) return { ok: false, error: "The role could not be changed. Try again." };
  if (!data?.length) return { ok: false, error: "That member's role cannot be changed here." };
  return done();
}

export async function removeMember(orgId: string, memberId: string): Promise<ActionResult> {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return { ok: false, error: "Your session ended. Sign in again." };
  const { data, error } = await sb
    .from("org_members")
    .delete()
    .eq("id", memberId)
    .eq("org_id", orgId)
    .neq("role", "owner")
    .neq("user_id", auth.user.id)
    .select("id");
  if (error) return { ok: false, error: "The member could not be removed. Try again." };
  if (!data?.length)
    return { ok: false, error: "Only owners and admins can remove members, and never an owner." };
  return done();
}

/** Rolls back every change that went live in the last 24 hours, newest first (spec section 17). */
export async function undoLast24Hours(
  siteId: string,
): Promise<{ ok: true; queued: number } | { ok: false; error: string }> {
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc("undo_last_24h", { _site: siteId });
  if (error) {
    return {
      ok: false,
      error: error.message.includes("not allowed")
        ? "Only owners and admins can undo changes."
        : "The changes could not be undone. Try again.",
    };
  }
  revalidatePath("/[org]/sites/[siteId]", "layout");
  return { ok: true, queued: Number(data ?? 0) };
}

export async function setKillSwitch(siteId: string, on: boolean, reason?: string): Promise<ActionResult> {
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_kill_switch", {
    _site: siteId,
    _on: on,
    _reason: reason?.trim() || null,
  });
  if (error) {
    return {
      ok: false,
      error: error.message.includes("not allowed")
        ? "Only owners and admins can use the kill switch."
        : "The kill switch could not be changed. Try again.",
    };
  }
  revalidatePath("/[org]/sites/[siteId]", "layout");
  return { ok: true };
}

/**
 * Sets or changes the signed in person's password. A password is the way in that always works: the
 * emailed link is single use, expires, only opens in the browser that asked for it, and the mail service
 * allows very few an hour. Nobody should be locked out of their own dashboard because of an inbox.
 */
export async function setPassword(password: string): Promise<ActionResult> {
  if (typeof password !== "string" || password.length < 10)
    return { ok: false, error: "Use at least 10 characters." };
  const sb = await supabaseServer();
  const { error } = await sb.auth.updateUser({ password });
  if (error)
    return {
      ok: false,
      error: error.message.toLowerCase().includes("weak")
        ? "That password is too easy to guess. Try a longer one."
        : "The password could not be saved. Sign in again and retry.",
    };
  return { ok: true };
}
