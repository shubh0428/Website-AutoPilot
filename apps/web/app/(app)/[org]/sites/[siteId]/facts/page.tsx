import type { Metadata } from "next";
import { ShieldCheck } from "lucide-react";
import { canAdmin, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { FactsTable, type FactRow } from "@/components/facts/facts-table";
import { FactConflicts, type ConflictRow } from "@/components/facts/fact-conflicts";

export const metadata: Metadata = { title: "Facts" };

export default async function FactsPage({ params }: { params: Promise<{ org: string; siteId: string }> }) {
  const { org, siteId } = await params;
  const ctx = await requireSite(org, siteId);
  const sb = await supabaseServer();
  const [{ data: facts }, { data: conflicts }, { data: members }] = await Promise.all([
    sb
      .from("facts")
      .select("id, key, value, source_url, confirmed, confirmed_by, confirmed_at, valid_from")
      .eq("site_id", siteId)
      .order("key"),
    sb
      .from("fact_conflicts")
      .select("id, key, values, created_at")
      .eq("site_id", siteId)
      .eq("status", "open")
      .order("created_at", { ascending: false }),
    sb.rpc("org_member_emails", { _org: ctx.org.id }),
  ]);
  const editable = canAdmin(ctx.role);
  const emails: Record<string, string> = Object.fromEntries(
    ((members ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]),
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-3">
        <h1 className="text-[24px] leading-8 font-semibold">Facts</h1>
        <p className="max-w-[68ch] text-[14px] text-muted">
          The single source of truth about your business: name, address, phone, team, prices. Ledger collects
          them from your pages and flags anywhere they disagree.
        </p>
        <p className="flex max-w-[68ch] items-start gap-2 rounded-[10px] border border-line bg-surface p-3 text-[13px]">
          <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" strokeWidth={1.75} />
          <span>
            Agents only use confirmed facts. Anything unconfirmed stays out of new pages, schema and answers
            until you switch it on.
            {editable ? null : " Only owners and admins can change facts."}
          </span>
        </p>
      </div>
      <FactConflicts siteId={siteId} conflicts={(conflicts ?? []) as ConflictRow[]} canEdit={editable} />
      <FactsTable
        siteId={siteId}
        facts={(facts ?? []) as FactRow[]}
        canEdit={editable}
        userId={ctx.userId}
        emails={emails}
      />
    </div>
  );
}
