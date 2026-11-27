import "server-only";
import { createClient } from "@supabase/supabase-js";
import { publicEnv } from "../env";

/** Service role client for server code only. Bypasses RLS: always check membership first. */
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return createClient(publicEnv.supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
