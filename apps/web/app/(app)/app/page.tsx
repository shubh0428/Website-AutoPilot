import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

/** Sends a signed in user to their first site, or to onboarding. */
export default async function AppIndex() {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect("/sign-in");
  // Pending team invites for this email become memberships before we pick a site.
  await sb.rpc("accept_invites");
  const { data: member } = await sb
    .from("org_members")
    .select("org_id, orgs(slug)")
    .eq("user_id", auth.user.id)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  const slug = (member?.orgs as unknown as { slug: string } | null)?.slug;
  if (!member || !slug) redirect("/onboarding");
  const { data: site } = await sb
    .from("sites")
    .select("id, onboarding_step, onboarding_done_at")
    .eq("org_id", member.org_id)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (!site) redirect("/onboarding");
  // Setup started in the wizard but not finished: carry on at the saved step.
  if (!site.onboarding_done_at && site.onboarding_step > 1)
    redirect(`/onboarding/${slug}/${site.id}/${site.onboarding_step}`);
  redirect(`/${slug}/sites/${site.id}/agents`);
}
