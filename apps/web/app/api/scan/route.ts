import { FREE_SCAN } from "@autopilot/core";
import { NextResponse } from "next/server";
import { checkScanUrl, clientIp, ipHash, overScanLimit, turnstileOk } from "@/lib/scan";
import { supabaseAdmin } from "@/lib/supabase/admin";

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Starts a free scan: checks the address and the daily limit, stores the scan and queues the job. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { url?: unknown; turnstileToken?: unknown } | null;
  if (!body) return fail("Send the website address to scan.", 400);

  const ip = clientIp(request.headers);
  if (!(await turnstileOk(body.turnstileToken, ip)))
    return fail("We could not confirm you are a person. Reload the page and try again.", 400);

  const checked = await checkScanUrl(body.url);
  if (!checked.ok) return fail(checked.error, 400);

  const hash = ipHash(ip);
  if (await overScanLimit(hash))
    return fail(
      `You have used today's ${FREE_SCAN.perIpPerDay} free scans from this network. Try again tomorrow.`,
      429,
    );

  const db = supabaseAdmin();
  const { data: scan, error } = await db
    .from("free_scans")
    .insert({ url: checked.url, ip_hash: hash, status: "queued" })
    .select("id")
    .single();
  if (error || !scan) return fail("We could not start the scan. Try again in a minute.", 500);

  const { error: queueError } = await db.rpc("enqueue_job", {
    _queue: "scan",
    _message: {
      site_id: null,
      job_type: "free_scan",
      input: { scan_id: scan.id, url: checked.url },
      idempotency_key: scan.id,
      requested_by: null,
    },
    _delay: 0,
  });
  if (queueError) {
    await db.from("free_scans").update({ status: "failed" }).eq("id", scan.id);
    return fail("We could not start the scan. Try again in a minute.", 500);
  }
  return NextResponse.json({ id: scan.id as string });
}
