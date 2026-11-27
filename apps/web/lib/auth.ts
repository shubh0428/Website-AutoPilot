import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";
import type { SiteRow } from "./rows";

export type Role = "owner" | "admin" | "approver" | "viewer";

export interface SiteContext {
  userId: string;
  email: string | null;
  org: { id: string; name: string; slug: string; plan: string; white_label: unknown };
  site: SiteRow;
  role: Role;
  sites: { id: string; name: string; domain: string }[];
}

/**
 * Loads org and site for the signed in user. RLS guarantees they can only see their own.
 * Cached per request, so the site layout and the page share one lookup. The JWT is verified locally
 * (getClaims with the project's signing keys) and every query runs in one parallel round.
 */
export const requireSite = cache(async (orgSlug: string, siteId: string): Promise<SiteContext> => {
  const sb = await supabaseServer();
  const [{ data: auth }, { data: site }, { data: members }, { data: sites }] = await Promise.all([
    sb.auth.getClaims(),
    sb
      .from("sites")
      .select("*, orgs!inner(id, name, slug, plan, white_label)")
      .eq("id", siteId)
      .eq("orgs.slug", orgSlug)
      .maybeSingle(),
    sb.from("org_members").select("role, user_id, orgs!inner(slug)").eq("orgs.slug", orgSlug),
    sb
      .from("sites")
      .select("id, name, domain, orgs!inner(slug)")
      .eq("orgs.slug", orgSlug)
      .order("created_at"),
  ]);
  const userId = auth?.claims.sub;
  if (!userId) redirect("/sign-in");
  const member = (members ?? []).find((m) => m.user_id === userId);
  if (!site || !member) notFound();
  const { orgs: org, ...siteRow } = site as SiteRow & { orgs: SiteContext["org"] };
  return {
    userId,
    email: typeof auth?.claims.email === "string" ? auth.claims.email : null,
    org,
    site: siteRow,
    role: member.role as Role,
    sites: (sites ?? []).map(({ id, name, domain }) => ({ id, name, domain })),
  };
});

export const canAdmin = (r: Role) => r === "owner" || r === "admin";
export const canApprove = (r: Role) => r !== "viewer";
