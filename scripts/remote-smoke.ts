// Remote smoke test for the Autopilot Core Supabase project: sign up a throwaway user, create an org
// and a site through RLS, run the demo job through the real queue and worker code, check the events.
// Reads .env.local; never prints keys. Usage: pnpm tsx scripts/remote-smoke.ts
import { readFileSync } from "node:fs";
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
}
// .env.local may use SUPABASE_URL / SUPABASE_ANON_KEY instead of the NEXT_PUBLIC_ names.
const PROJECT_URL = "https://oldayrdkjefalcsqsjow.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_URL ??= process.env.SUPABASE_URL ?? PROJECT_URL;
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= process.env.SUPABASE_ANON_KEY;
delete process.env.SUPABASE_URL;
if (process.env.NEXT_PUBLIC_SUPABASE_URL !== PROJECT_URL)
  throw new Error("STOP: not the Autopilot Core project");
process.env.DEMO_STEP_MS = "50";
process.env.LLM_MOCK = "1";

// Dynamic on purpose: the worker's env module reads DEMO_STEP_MS when it loads, so it must load after the lines above.
const { createClient } = await import("@supabase/supabase-js");
const { processRecord, readOne } = await import("../apps/worker/src/runtime/consumer");
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const user = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false },
});

const email = `smoke+${Date.now()}@autopilot-core.test`;
const password = `pw-${Math.random().toString(36).slice(2)}-A1`;
const { error: cErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
if (cErr) throw cErr;
await user.auth.signInWithPassword({ email, password });
const slug = `smoke-${Math.random().toString(36).slice(2, 8)}`;
const { data: orgId, error: oErr } = await user.rpc("create_org", {
  _name: "Remote smoke test",
  _slug: slug,
});
if (oErr) throw oErr;
const { data: site, error: sErr } = await user
  .from("sites")
  .insert({ org_id: orgId, url: "https://smoke.example/", domain: `${slug}.example`, name: "smoke.example" })
  .select("id")
  .single();
if (sErr) throw sErr;
const { data: runId, error: jErr } = await user.rpc("request_job", { _site: site.id, _job_type: "demo" });
if (jErr) throw jErr;
for (let i = 0; i < 10; i++) {
  const rec = await readOne("scan");
  if (!rec) break;
  await processRecord("scan", rec);
}
const { data: run } = await user.from("agent_runs").select("status").eq("id", runId).single();
const { data: events } = await user.from("agent_events").select("agent, kind, payload").eq("run_id", runId);
const { count: cards } = await user
  .from("agent_status")
  .select("id", { count: "exact", head: true })
  .eq("site_id", site.id);
const phases = (events ?? []).map((e) => (e.payload as { phase?: string }).phase).filter(Boolean);
console.info(JSON.stringify({ run: run?.status, events: events?.length, phases, cards, org: slug }));
if (run?.status !== "succeeded" || !phases.includes("done") || cards !== 22) process.exit(1);
