import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { canAdmin, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { cn } from "@/components/ui/cn";
import { ContentCalendar, SuggestTopic, type TopicRow } from "@/components/content/content-calendar";
import {
  CONTENT_STATUSES,
  CONTENT_STATUS_LABEL,
  StatusMark,
  isContentStatus,
} from "@/components/content/content-status";

export const metadata: Metadata = { title: "Content" };

export default async function ContentPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; siteId: string }>;
  searchParams: Promise<{ status?: string; month?: string }>;
}) {
  const { org, siteId } = await params;
  const sp = await searchParams;
  const ctx = await requireSite(org, siteId);
  const sb = await supabaseServer();
  const { data } = await sb
    .from("content_calendar")
    .select("id, topic, target_query, intent, status, publish_at, created_at")
    .eq("site_id", siteId)
    .order("created_at", { ascending: false });
  const all = (data ?? []) as TopicRow[];

  const status = isContentStatus(sp.status) ? sp.status : null;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const m = /^(\d{4})-(\d{2})$/.exec(sp.month ?? "");
  const year = m ? Number(m[1]) : now.getUTCFullYear();
  const month = m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? Number(m[2]) - 1 : now.getUTCMonth();
  const monthName = new Date(Date.UTC(year, month, 1)).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  const base = `/${org}/sites/${siteId}/content`;
  const href = (next: { status?: string | null; month?: string | null }) => {
    const q = new URLSearchParams();
    const s = next.status === undefined ? status : next.status;
    const mo = next.month === undefined ? (m ? sp.month! : null) : next.month;
    if (s) q.set("status", s);
    if (mo) q.set("month", mo);
    const qs = q.toString();
    return qs ? `${base}?${qs}` : base;
  };
  const monthParam = (offset: number) => {
    const d = new Date(Date.UTC(year, month + offset, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  const counts = new Map<string, number>();
  for (const t of all) counts.set(t.status, (counts.get(t.status) ?? 0) + 1);
  const items = status ? all.filter((t) => t.status === status) : all;
  const editable = canAdmin(ctx.role);

  const chip = (active: boolean) =>
    cn(
      "touch-target inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium",
      active ? "border-line-strong bg-surface-2 text-fg" : "border-line text-muted hover:text-fg",
    );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[24px] leading-8 font-semibold">Content</h1>
          <p className="max-w-[68ch] text-[14px] text-muted">
            Topics Scribe plans to write, each aimed at a search your buyers make. Nothing is drafted until it
            is approved, and nothing is published until you have seen the draft.
          </p>
        </div>
        {editable ? <SuggestTopic siteId={siteId} /> : null}
      </div>

      <nav aria-label="Filter by status" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        <Link
          href={href({ status: null })}
          replace
          scroll={false}
          aria-current={!status ? "page" : undefined}
          className={chip(!status)}
        >
          All <span className="tabular text-muted">{all.length}</span>
        </Link>
        {CONTENT_STATUSES.map((s) => (
          <Link
            key={s}
            href={href({ status: s })}
            replace
            scroll={false}
            aria-current={status === s ? "page" : undefined}
            className={chip(status === s)}
          >
            <StatusMark status={s} />
            {CONTENT_STATUS_LABEL[s]} <span className="tabular text-muted">{counts.get(s) ?? 0}</span>
          </Link>
        ))}
      </nav>

      {all.length === 0 ? (
        <div className="rounded-[10px] border border-dashed border-line-strong p-5 text-[14px]">
          <p className="font-medium">No topics yet.</p>
          <p className="mt-1 max-w-[68ch] text-muted">
            Rival fills the calendar with topics your competitors rank for and you do not, after the first
            full scan with competitors added. You can also suggest your own.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Link
              href={href({ month: monthParam(-1) })}
              replace
              scroll={false}
              aria-label="Previous month"
              className="touch-target grid size-8 place-items-center rounded-[8px] border border-line hover:border-line-strong"
            >
              <ChevronLeft aria-hidden className="size-4" />
            </Link>
            <h2 className="tabular min-w-[140px] text-center text-[16px] font-semibold">{monthName}</h2>
            <Link
              href={href({ month: monthParam(1) })}
              replace
              scroll={false}
              aria-label="Next month"
              className="touch-target grid size-8 place-items-center rounded-[8px] border border-line hover:border-line-strong"
            >
              <ChevronRight aria-hidden className="size-4" />
            </Link>
            {m ? (
              <Link
                href={href({ month: null })}
                replace
                scroll={false}
                className="touch-target ml-1 inline-flex h-8 items-center rounded-[8px] px-2 text-[13px] text-muted hover:text-fg"
              >
                This month
              </Link>
            ) : null}
          </div>
          {items.length === 0 ? (
            <p className="rounded-[10px] border border-line bg-surface p-4 text-[14px] text-muted">
              No topics are {CONTENT_STATUS_LABEL[status!].toLowerCase()} right now.{" "}
              <Link href={href({ status: null })} replace className="text-fg underline underline-offset-4">
                Show all topics
              </Link>
            </p>
          ) : (
            <ContentCalendar
              siteId={siteId}
              items={items}
              year={year}
              month={month}
              today={today}
              canEdit={editable}
            />
          )}
        </div>
      )}
    </div>
  );
}
