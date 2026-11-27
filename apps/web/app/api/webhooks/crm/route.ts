// CRM leads (C07) and closed deals (C09). Verification and mapping live in lib/webhooks.ts.
import { handleCrmWebhook } from "@/lib/webhooks";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleCrmWebhook(supabaseAdmin(), request);
}
