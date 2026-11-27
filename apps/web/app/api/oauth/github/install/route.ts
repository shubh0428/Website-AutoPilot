import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { signState } from "../state";

/** Sends an owner or admin to GitHub to install the Autopilot Core GitHub App on the repos they pick. */
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl;
  const siteId = searchParams.get("site") ?? "";
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) {
    return NextResponse.redirect(
      new URL(`/sign-in?next=${encodeURIComponent(`/api/oauth/github/install?site=${siteId}`)}`, origin),
    );
  }
  if (!/^[0-9a-f-]{36}$/i.test(siteId)) return NextResponse.redirect(new URL("/app", origin));
  // RLS: the site is only visible to members of its org.
  const { data: site } = await sb
    .from("sites")
    .select("id, org_id, orgs(slug)")
    .eq("id", siteId)
    .maybeSingle();
  if (!site) return NextResponse.redirect(new URL("/app", origin));
  const { data: member } = await sb
    .from("org_members")
    .select("role")
    .eq("org_id", site.org_id)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  const orgs: unknown = site.orgs;
  const slug =
    orgs && typeof orgs === "object" && "slug" in orgs && typeof orgs.slug === "string" ? orgs.slug : null;
  const back = new URL(`/onboarding/${slug}/${siteId}/4`, origin);
  back.searchParams.set("key", "github");
  if (!slug || (member?.role !== "owner" && member?.role !== "admin")) {
    back.searchParams.set("error", "role");
    return NextResponse.redirect(back);
  }
  const app = process.env.GITHUB_APP_SLUG;
  if (!app) {
    back.searchParams.set("error", "app");
    return NextResponse.redirect(back);
  }
  const target = new URL(`https://github.com/apps/${encodeURIComponent(app)}/installations/new`);
  target.searchParams.set("state", signState(siteId, auth.user.id));
  return NextResponse.redirect(target);
}
