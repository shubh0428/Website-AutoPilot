import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";
import { processRecord } from "../../apps/worker/src/runtime/consumer";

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

/**
 * Runs queued jobs for ONE site until the queues are empty for it. Messages for other sites are put back
 * (visible again after a second), so test files and parallel developers never run each other's jobs.
 */
export async function drainFor(siteId: string | null, queues: string[], rounds = 60): Promise<number> {
  const a = admin();
  let processed = 0;
  for (let i = 0; i < rounds; i++) {
    let own = 0;
    for (const q of queues) {
      // Read a batch so our message is found even when other sites' messages are queued ahead of it.
      const { data } = await a.rpc("read_jobs", { _queue: q, _vt: 120, _qty: 25 });
      for (const rec of (data ?? []) as {
        msg_id: number;
        read_ct: number;
        enqueued_at: string;
        message: unknown;
      }[]) {
        const msg = rec.message as { site_id?: string | null };
        if (msg.site_id !== siteId) {
          await a.rpc("retry_job_later", { _queue: q, _msg_id: rec.msg_id, _delay_seconds: 1 });
          continue;
        }
        own++;
        processed++;
        await processRecord(q as never, rec);
      }
    }
    if (!own) return processed;
  }
  return processed;
}
