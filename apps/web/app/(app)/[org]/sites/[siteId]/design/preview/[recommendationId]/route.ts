// Serves a rendered design option as a real web page.
//
// Supabase Storage deliberately answers text/plain for stored HTML, so that nobody can host a page on
// its domain and have it run as one. That is the right call for them, and it is why a signed link
// showed the source code instead of the design.
//
// So the page is served from here instead, where we control the headers and can lock it down. It is
// sandboxed, nothing may run in it, and it may only load pictures and fonts. Access is the member's
// own session, so one organisation can never read another's designs.

import { requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { designIsOn } from "@/components/design/load";

/**
 * Nothing in a generated design needs to run. No scripts, no frames, no forms posting anywhere, and
 * the page cannot reach back into the dashboard around it.
 */
const SANDBOX =
  "sandbox; default-src 'none'; img-src https: data: blob:; style-src 'unsafe-inline'; " +
  "font-src https: data:; form-action 'none'; frame-ancestors 'self'";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ org: string; siteId: string; recommendationId: string }> },
) {
  const { org, siteId, recommendationId } = await params;
  const ctx = await requireSite(org, siteId);
  if (!designIsOn(ctx.site)) return new Response("Design is not switched on for this site.", { status: 404 });

  const sb = await supabaseServer();
  const { data: rec } = await sb
    .from("design_recommendations")
    .select("preview_path, page_type, option_label")
    .eq("id", recommendationId)
    .eq("site_id", siteId)
    .maybeSingle();
  if (!rec?.preview_path) return new Response("That design could not be found.", { status: 404 });

  const { data: file, error } = await sb.storage.from("design").download(rec.preview_path);
  if (error || !file) return new Response("That design could not be opened.", { status: 404 });

  return new Response(await file.text(), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      // Shown in the browser, never saved to disk.
      "content-disposition": "inline",
      "content-security-policy": SANDBOX,
      "x-content-type-options": "nosniff",
      // A design can change when a new set is built, so it is never cached.
      "cache-control": "private, no-store",
    },
  });
}
