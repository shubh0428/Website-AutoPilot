"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { domainOf, normaliseUrl, slugify } from "@/lib/format";

export interface OnboardState {
  error?: string;
}

const schema = z.object({ workspace: z.string().trim().min(2).max(80), url: z.string().trim().min(4) });

export async function createWorkspace(_prev: OnboardState, form: FormData): Promise<OnboardState> {
  const parsed = schema.safeParse({ workspace: form.get("workspace"), url: form.get("url") });
  if (!parsed.success) return { error: "Add a workspace name and your website address." };
  const url = normaliseUrl(parsed.data.url);
  if (!url) return { error: "That does not look like a website address. Try example.com." };
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect("/sign-in");

  // Reuse the user's org if they already have one.
  const { data: existing } = await sb
    .from("org_members")
    .select("org_id, orgs(slug)")
    .eq("user_id", auth.user.id)
    .limit(1)
    .maybeSingle();
  let orgId = existing?.org_id as string | undefined;
  let slug = (existing?.orgs as unknown as { slug: string } | null)?.slug;
  if (!orgId) {
    slug = `${slugify(parsed.data.workspace) || "workspace"}-${Math.random().toString(36).slice(2, 6)}`;
    const { data, error } = await sb.rpc("create_org", { _name: parsed.data.workspace, _slug: slug });
    if (error || !data) return { error: "We could not create the workspace. Try a different name." };
    orgId = data as string;
  }
  const domain = domainOf(url);
  const { data: site, error } = await sb
    .from("sites")
    .insert({ org_id: orgId, url, domain, name: domain, status: "onboarding" })
    .select("id")
    .single();
  if (error || !site)
    return {
      error:
        error?.code === "23505" ? "That website is already in this workspace." : "We could not add the site.",
    };
  redirect(`/${slug}/sites/${site.id}/agents`);
}
