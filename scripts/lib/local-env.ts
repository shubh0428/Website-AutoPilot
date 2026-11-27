// Reads the LOCAL Supabase stack's URL and keys from `supabase status -o env`.
// Used by tests, the self check and the e2e runner so they never touch the remote project.
import { execFileSync } from "node:child_process";

export interface LocalSupabase {
  apiUrl: string;
  anonKey: string;
  serviceRoleKey: string;
  dbUrl: string;
}

export function localSupabase(): LocalSupabase {
  const out = execFileSync("supabase", ["status", "-o", "env"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const env: Record<string, string> = {};
  for (const line of out.split("\n")) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?$/);
    if (m) env[m[1]!] = m[2]!;
  }
  const apiUrl = env.API_URL;
  if (!apiUrl || !/127\.0\.0\.1|localhost/.test(apiUrl))
    throw new Error("Local Supabase is not running. Run `supabase start`.");
  return {
    apiUrl,
    anonKey: env.ANON_KEY ?? env.PUBLISHABLE_KEY ?? "",
    serviceRoleKey: env.SERVICE_ROLE_KEY ?? env.SECRET_KEY ?? "",
    dbUrl: env.DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
  };
}

/** Puts the local stack into process.env for code that reads the usual variable names. */
export function useLocalSupabaseEnv(): LocalSupabase {
  const l = localSupabase();
  process.env.NEXT_PUBLIC_SUPABASE_URL = l.apiUrl;
  process.env.SUPABASE_URL = l.apiUrl;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = l.anonKey;
  process.env.SUPABASE_SERVICE_ROLE_KEY = l.serviceRoleKey;
  process.env.SUPABASE_DB_URL = l.dbUrl;
  return l;
}
