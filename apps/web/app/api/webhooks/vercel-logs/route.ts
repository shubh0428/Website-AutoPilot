// Vercel log drain: crawler visits per page (C05). Verification and mapping live in lib/webhooks.ts.
import { handleVercelLogs } from "@/lib/webhooks";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleVercelLogs(supabaseAdmin(), request);
}
