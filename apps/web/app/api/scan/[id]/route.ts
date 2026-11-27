import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** Polling fallback for the live scan page: status only, the page renders the result server side. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Scan not found." }, { status: 404 });
  const { data } = await supabaseAdmin().from("free_scans").select("status").eq("id", id).maybeSingle();
  if (!data) return NextResponse.json({ error: "Scan not found." }, { status: 404 });
  return NextResponse.json({ status: data.status as string }, { headers: { "Cache-Control": "no-store" } });
}
