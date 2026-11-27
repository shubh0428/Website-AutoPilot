// Vercel production deployments (T01). Verification and mapping live in lib/webhooks.ts.
import { handleVercelWebhook } from "@/lib/webhooks";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleVercelWebhook(supabaseAdmin(), request);
}
