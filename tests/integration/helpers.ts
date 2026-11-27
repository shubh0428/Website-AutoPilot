import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";

export const url = () => process.env.SUPABASE_URL!;
export const admin = () =>
  createClient(url(), process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
export const anon = () =>
  createClient(url(), process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL });
  await c.connect();
  try {
    return (await c.query(text, params)).rows as T[];
  } finally {
    await c.end();
  }
}

export interface TestTenant {
  client: SupabaseClient;
  userId: string;
  orgId: string;
  siteId: string;
  email: string;
}

/** A user who owns one org with one site, signed in with a real JWT so RLS applies. */
export async function makeTenant(
  label: string,
  role: "owner" | "viewer" = "owner",
  joinOrg?: string,
): Promise<TestTenant> {
  const a = admin();
  const email = `${label}+${Date.now()}${Math.random().toString(36).slice(2, 6)}@example.com`;
  const password = `pw-${Math.random().toString(36).slice(2)}-A1`;
  const { data: u, error } = await a.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const client = anon();
  const { error: signErr } = await client.auth.signInWithPassword({ email, password });
  if (signErr) throw signErr;

  if (joinOrg) {
    await a.from("org_members").insert({ org_id: joinOrg, user_id: u.user.id, role });
    const { data: site } = await a.from("sites").select("id").eq("org_id", joinOrg).limit(1).single();
    return { client, userId: u.user.id, orgId: joinOrg, siteId: site!.id, email };
  }

  const slug = `${label}-${Math.random().toString(36).slice(2, 8)}`;
  const { data: orgId, error: orgErr } = await client.rpc("create_org", {
    _name: `${label} org`,
    _slug: slug,
  });
  if (orgErr) throw orgErr;
  const domain = `${slug}.example`;
  const { data: site, error: siteErr } = await client
    .from("sites")
    .insert({ org_id: orgId, url: `https://${domain}/`, domain, name: domain })
    .select("id")
    .single();
  if (siteErr) throw siteErr;
  return { client, userId: u.user.id, orgId: orgId as string, siteId: site.id, email };
}
