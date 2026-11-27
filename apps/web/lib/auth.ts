import "server-only";
import { notFound, redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";
import type { SiteRow } from "./rows";

export type Role = "owner" | "admin" | "approver" | "viewer";

export interface SiteContext {
  userId: string;
  email: string | null;
  org: { id: string; name: string; slug: string; plan: string };
  site: SiteRow;
  role: Role;
  sites: { id: string; name: string; domain: string }[];
}

/** Loads org and site for the signed in user. RLS guarantees they can only see their own. */
export async function requireSite(orgSlug: string, siteId: string): Promise<SiteContext> {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect("/sign-in");
  const { data: org } = await sb
    .from("orgs")
    .select("id, name, slug, plan")
    .eq("slug", orgSlug)
    .maybeSingle();
  if (!org) notFound();
  const [{ data: site }, { data: member }, { data: sites }] = await Promise.all([
    sb.from("sites").select("*").eq("id", siteId).eq("org_id", org.id).maybeSingle(),
    sb.from("org_members").select("role").eq("org_id", org.id).eq("user_id", auth.user.id).maybeSingle(),
    sb.from("sites").select("id, name, domain").eq("org_id", org.id).order("created_at"),
  ]);
  if (!site || !member) notFound();
  return {
    userId: auth.user.id,
    email: auth.user.email ?? null,
    org,
    site: site as SiteRow,
    role: member.role as Role,
    sites: sites ?? [],
  };
}

export const canAdmin = (r: Role) => r === "owner" || r === "admin";
export const canApprove = (r: Role) => r !== "viewer";
