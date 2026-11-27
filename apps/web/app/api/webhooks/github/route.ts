// GitHub push and pull request events (T01, T02, C11). Verification and mapping live in lib/webhooks.ts.
import { handleGithubWebhook } from "@/lib/webhooks";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleGithubWebhook(supabaseAdmin(), request);
}
