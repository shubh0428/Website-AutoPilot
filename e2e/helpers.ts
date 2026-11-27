import type { Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { localSupabase } from "../scripts/lib/local-env";

export function adminClient() {
  const l = localSupabase();
  return createClient(l.apiUrl, l.serviceRoleKey, { auth: { persistSession: false } });
}

/** Signs a fresh user in through the real magic link route. */
export async function signInFresh(page: Page, email = `e2e+${Date.now()}@example.com`) {
  const admin = adminClient();
  await admin.auth.admin.createUser({ email, email_confirm: true });
  const { data } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  await page.goto(`/auth/confirm?token_hash=${data.properties!.hashed_token}&type=magiclink&next=/app`);
  return email;
}
