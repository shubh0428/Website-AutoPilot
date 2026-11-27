import { NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabase/admin";

const bodySchema = z.object({ email: z.string().trim().toLowerCase().pipe(z.email().max(320)) });

/** Saves the email for the full report on a free scan and marks it as a lead. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success)
    return NextResponse.json({ error: "Scan not found." }, { status: 404 });
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json(
      { error: "Enter a valid email address, like you@company.com." },
      { status: 400 },
    );
  const { data, error } = await supabaseAdmin()
    .from("free_scans")
    .update({ email: parsed.data.email, lead_created: true })
    .eq("id", id)
    .select("id");
  if (error) return NextResponse.json({ error: "We could not save your email. Try again." }, { status: 500 });
  if (!data?.length) return NextResponse.json({ error: "Scan not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
