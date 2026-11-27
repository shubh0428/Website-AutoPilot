// Shared helpers for the local demo scripts (scripts/demo-*.sh). LOCAL Supabase only: every client here is
// built from `supabase status`, which refuses anything that is not 127.0.0.1 or localhost.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { localSupabase } from "../lib/local-env";

export const DEMO_EMAIL = "demo.owner@example.com";
export const DEMO_ORG = { name: "Studio Nord", slug: "studio-nord" };
export const APP = "http://localhost:3100";
export const MOCK_PORT = 4700;
export const DEMO_SITE_URL = `http://127.0.0.1:${MOCK_PORT}/`;
const STATE_FILE = ".demo/state.json";

export interface DemoState {
  orgId: string;
  slug: string;
  siteId: string;
  userId: string;
  seeded?: boolean;
}

export const local = localSupabase();
export const admin: SupabaseClient = createClient(local.apiUrl, local.serviceRoleKey, {
  auth: { persistSession: false },
});

export function readState(): DemoState | null {
  return existsSync(STATE_FILE) ? (JSON.parse(readFileSync(STATE_FILE, "utf8")) as DemoState) : null;
}
export function writeState(s: DemoState) {
  mkdirSync(".demo", { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const log = (msg: string) => console.info(`  ${msg}`);

/**
 * A signed in client for the demo owner, for actions that must go through the owner's permissions
 * (approvals). The password is random per run and never printed; the owner signs in by email link.
 */
export async function ownerClient(userId: string): Promise<SupabaseClient> {
  const password = `${randomBytes(18).toString("base64url")}-A1`;
  const { error } = await admin.auth.admin.updateUserById(userId, { password });
  if (error) throw new Error(`Could not prepare the demo owner: ${error.message}`);
  const c = createClient(local.apiUrl, local.anonKey, { auth: { persistSession: false } });
  const { error: signErr } = await c.auth.signInWithPassword({ email: DEMO_EMAIL, password });
  if (signErr) throw new Error(`Could not sign in the demo owner: ${signErr.message}`);
  return c;
}

/** A one time sign in link for the demo owner (valid for about an hour). Printed to the terminal only. */
export async function signInLink(next = "/app"): Promise<string> {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: DEMO_EMAIL });
  if (error || !data.properties?.hashed_token)
    throw new Error(`Could not make a sign in link: ${error?.message}`);
  return `${APP}/auth/confirm?token_hash=${data.properties.hashed_token}&type=magiclink&next=${encodeURIComponent(next)}`;
}

/** Waits until the worker has finished a run (or gives up after `timeoutMs`). */
export async function waitForRun(runId: string, timeoutMs = 300_000): Promise<string> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const { data } = await admin.from("agent_runs").select("status").eq("id", runId).single();
    if (data && ["succeeded", "failed", "cancelled"].includes(data.status)) return data.status as string;
    await sleep(1500);
  }
  return "timeout";
}

export async function requestJob(siteId: string, jobType: string, input: Record<string, unknown> = {}) {
  const { data, error } = await admin.rpc("request_job", {
    _site: siteId,
    _job_type: jobType,
    _input: input,
  });
  if (error) throw new Error(`Could not queue ${jobType}: ${error.message}`);
  return data as string;
}

export async function workerUp(): Promise<boolean> {
  try {
    return (await fetch("http://localhost:8190/health")).ok;
  } catch {
    return false;
  }
}
