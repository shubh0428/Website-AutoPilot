"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { supabaseServer } from "@/lib/supabase/server";
import { domainOf, slugify } from "@/lib/format";
import { checkScanUrl } from "@/lib/scan";
import { jobKey, wizardPath } from "./_lib/steps";

export interface StartState {
  error?: string;
  url?: string;
  business?: string;
}

const schema = z.object({
  url: z.string().trim().min(1).max(2048),
  business: z.string().trim().max(80).optional().default(""),
});

/**
 * Step 1: the URL is the only required input. Creates the workspace (first time only) and the site, queues
 * the full scan, saves step 2 and goes there.
 */
export async function startWithUrl(_prev: StartState, form: FormData): Promise<StartState> {
  const parsed = schema.safeParse({ url: form.get("url"), business: form.get("business") ?? "" });
  if (!parsed.success) return { error: "Paste your website address, for example example.com." };
  const echo = { url: parsed.data.url, business: parsed.data.business };
  const checked = await checkScanUrl(parsed.data.url);
  if (!checked.ok) return { ...echo, error: checked.error };
  const url = checked.url;
  const domain = domainOf(url);

  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user)
    redirect(`/sign-in?next=${encodeURIComponent(`/onboarding?url=${encodeURIComponent(url)}`)}`);

  // Reuse a workspace where the user can add sites; otherwise create one named after the business.
  const { data: memberships } = await sb
    .from("org_members")
    .select("org_id, role, orgs(slug)")
    .eq("user_id", auth.user.id)
    .in("role", ["owner", "admin"])
    .order("created_at")
    .limit(1);
  const own = memberships?.[0];
  const orgs: unknown = own?.orgs;
  let slug =
    orgs && typeof orgs === "object" && "slug" in orgs && typeof orgs.slug === "string"
      ? orgs.slug
      : undefined;
  let orgId = own?.org_id as string | undefined;
  if (!orgId || !slug) {
    const name = parsed.data.business || domain;
    slug = `${slugify(name).slice(0, 40) || "workspace"}-${Math.random().toString(36).slice(2, 6)}`;
    const { data, error } = await sb.rpc("create_org", { _name: name, _slug: slug });
    if (error || typeof data !== "string")
      return { ...echo, error: "We could not create your workspace. Try again." };
    orgId = data;
  }

  const { data: site, error } = await sb
    .from("sites")
    .insert({
      org_id: orgId,
      url,
      domain,
      name: parsed.data.business || domain,
      status: "onboarding",
      onboarding_step: 2,
    })
    .select("id")
    .single();
  if (error?.code === "23505") {
    // Already added: pick up where the wizard left off.
    const { data: existing } = await sb
      .from("sites")
      .select("id, onboarding_step")
      .eq("org_id", orgId)
      .eq("domain", domain)
      .maybeSingle();
    if (existing)
      redirect(wizardPath(slug, existing.id as string, (existing.onboarding_step as number) || 2));
  }
  if (error || !site) return { ...echo, error: "We could not add the site. Try again." };

  // The free scan doubles as the sales demo: start the full scan straight away.
  await sb.rpc("request_job", {
    _site: site.id,
    _job_type: "full_scan",
    _input: {},
    _idempotency_key: jobKey.scan(site.id as string),
  });
  redirect(wizardPath(slug, site.id as string, 2));
}
