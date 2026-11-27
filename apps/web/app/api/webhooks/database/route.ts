// New rows from the client's database or CMS (T03). Verification and mapping live in lib/webhooks.ts.
import { handleDatabaseWebhook } from "@/lib/webhooks";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleDatabaseWebhook(supabaseAdmin(), request);
}
