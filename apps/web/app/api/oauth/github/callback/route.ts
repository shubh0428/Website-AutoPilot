import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { verifyState } from "../state";

/**
 * GitHub App setup URL. GitHub sends the installation id and our signed state back here after the owner
 * installs the app (or asks their GitHub org admin to). We save the installation on the site's GitHub
 * connection, then the wizard asks which repository to use.
 */
export async function GET(request: NextRequest) {
  const { origin, searchParams } = request.nextUrl;
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return NextResponse.redirect(new URL("/sign-in?error=link", origin));

  const siteId = verifyState(searchParams.get("state"), auth.user.id);
  if (!siteId) return NextResponse.redirect(new URL("/app", origin));
  const { data: site } = await sb.from("sites").select("id, orgs(slug)").eq("id", siteId).maybeSingle();
  const orgs: unknown = site?.orgs;
  const slug =
    orgs && typeof orgs === "object" && "slug" in orgs && typeof orgs.slug === "string" ? orgs.slug : null;
  if (!site || !slug) return NextResponse.redirect(new URL("/app", origin));
  const back = new URL(`/onboarding/${slug}/${siteId}/4`, origin);
  back.searchParams.set("key", "github");

  const installation = searchParams.get("installation_id");
  const requested = searchParams.get("setup_action") === "request";
  if (!requested && !(installation && /^\d{1,20}$/.test(installation))) {
    back.searchParams.set("error", "install");
    return NextResponse.redirect(back);
  }

  const { data: existing } = await sb
    .from("connections")
    .select("meta")
    .eq("site_id", siteId)
    .eq("type", "github")
    .maybeSingle();
  const meta: Record<string, unknown> = { ...(existing?.meta ?? {}) };
  if (installation) meta.installation_id = installation;
  // RLS: only owners and admins can write connections; zero rows back means the user lacks the role.
  const { data: saved, error } = await sb
    .from("connections")
    .upsert(
      {
        site_id: siteId,
        type: "github",
        // A GitHub org admin still has to approve a requested install.
        status: requested && !installation ? "connecting" : "connected",
        meta,
        last_checked_at: new Date().toISOString(),
      },
      { onConflict: "site_id,type" },
    )
    .select("id");
  if (error || !saved?.length) back.searchParams.set("error", "role");
  else back.searchParams.set("connected", "github");
  return NextResponse.redirect(back);
}
