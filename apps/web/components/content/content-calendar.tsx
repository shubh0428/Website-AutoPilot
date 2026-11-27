"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/toast";
import { approveTopic, suggestTopic } from "@/app/(app)/[org]/sites/[siteId]/content/actions";
import { CONTENT_STATUS_LABEL, ContentStatusPill, StatusMark, type ContentStatus } from "./content-status";

export interface TopicRow {
  id: string;
  topic: string;
  target_query: string | null;
  intent: string | null;
  status: ContentStatus;
  publish_at: string | null;
  created_at: string;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const dayKey = (iso: string) => iso.slice(0, 10);
const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

export function ContentCalendar({
  siteId,
  items,
  year,
  month,
  today,
  canEdit,
}: {
  siteId: string;
  items: TopicRow[];
  /** Month shown in the grid, 0 based month as in Date. */
  year: number;
  month: number;
  today: string;
  canEdit: boolean;
}) {
  const [approved, setApproved] = useState<Set<string>>(new Set());
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selectedId = params.get("topic");

  const rows = items.map((t) => (approved.has(t.id) ? { ...t, status: "approved" as const } : t));
  const selected = rows.find((t) => t.id === selectedId) ?? null;

  const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;
  const inMonth = rows
    .filter((t) => t.publish_at && dayKey(t.publish_at).startsWith(monthPrefix))
    .sort((a, b) => a.publish_at!.localeCompare(b.publish_at!));
  const unscheduled = rows.filter((t) => !t.publish_at);
  const byDay = new Map<string, TopicRow[]>();
  for (const t of inMonth) {
    const k = dayKey(t.publish_at!);
    byDay.set(k, [...(byDay.get(k) ?? []), t]);
  }

  const returnTo = useRef<string | null>(selectedId);

  // The drawer is driven by the URL, so focus goes back to the visible opener once the topic leaves it.
  useEffect(() => {
    if (selectedId || !returnTo.current) return;
    const id = returnTo.current;
    returnTo.current = null;
    const t = setTimeout(() => {
      const openers = document.querySelectorAll<HTMLElement>(`[data-opener="${id}"]`);
      [...openers].find((el) => el.offsetParent !== null)?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [selectedId]);

  function select(id: string | null) {
    if (id) returnTo.current = id;
    const next = new URLSearchParams(params.toString());
    if (id) next.set("topic", id);
    else next.delete("topic");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }
  const nextLater = rows
    .filter((t) => t.publish_at && dayKey(t.publish_at).slice(0, 7) > monthPrefix)
    .sort((a, b) => a.publish_at!.localeCompare(b.publish_at!))[0];

  async function approve(t: TopicRow) {
    setApproved((s) => new Set(s).add(t.id));
    const res = await approveTopic(siteId, t.id);
    if (!res.ok) {
      setApproved((s) => {
        const n = new Set(s);
        n.delete(t.id);
        return n;
      });
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({ message: `Approved "${t.topic}". Scribe will draft it and send it to you for review.` });
    router.refresh();
  }

  function showMonth(iso: string) {
    const next = new URLSearchParams(params.toString());
    next.set("month", iso.slice(0, 7));
    next.delete("topic");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  // Month grid, weeks start on Monday.
  const first = new Date(Date.UTC(year, month, 1));
  const offset = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cells: (string | null)[] = [];
  for (let i = 0; i < offset; i++) cells.push(null);
  for (let d = 1; d <= days; d++) cells.push(`${monthPrefix}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);

  return (
    <>
      {inMonth.length === 0 && nextLater ? (
        <p className="mb-3 flex flex-wrap items-center gap-x-2 text-[13px] text-muted">
          Nothing is scheduled this month. Next up: {nextLater.topic}, {longDate(nextLater.publish_at!)}.
          <button
            type="button"
            onClick={() => showMonth(nextLater.publish_at!)}
            className="touch-target inline-flex h-7 items-center rounded-[8px] px-1 font-medium text-fg underline underline-offset-4"
          >
            Go to that month
          </button>
        </p>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* Desktop: month grid */}
        <div className="hidden overflow-hidden rounded-[10px] border border-line bg-surface md:block">
          <div
            aria-hidden
            className="grid grid-cols-7 border-b border-line text-[12px] font-medium text-muted"
          >
            {WEEKDAYS.map((d) => (
              <span key={d} className="px-2 py-2">
                {d}
              </span>
            ))}
          </div>
          <ol className="grid grid-cols-7" aria-label="Month calendar">
            {cells.map((day, i) =>
              day ? (
                <li
                  key={day}
                  className={cn(
                    "min-h-[104px] border-line p-1.5",
                    i % 7 !== 6 && "border-r",
                    i < cells.length - 7 && "border-b",
                  )}
                >
                  <p
                    className={cn(
                      "tabular mb-1 inline-grid size-6 place-items-center rounded-full text-[12px]",
                      day === today ? "bg-accent font-semibold text-accent-ink" : "text-muted",
                    )}
                  >
                    <span className="sr-only">{longDate(day)}</span>
                    <span aria-hidden>{Number(day.slice(8))}</span>
                  </p>
                  <ul className="flex flex-col gap-1">
                    {(byDay.get(day) ?? []).map((t) => (
                      <li key={t.id}>
                        <button
                          type="button"
                          data-opener={t.id}
                          onClick={() => select(t.id)}
                          aria-label={`${t.topic}, ${CONTENT_STATUS_LABEL[t.status]}`}
                          className={cn(
                            "flex h-7 w-full items-center gap-1.5 rounded-[6px] border border-line bg-surface-2 px-1.5 text-left text-[12px] hover:border-line-strong",
                            t.id === selectedId && "border-line-strong",
                          )}
                        >
                          <StatusMark status={t.status} />
                          <span className="truncate">{t.topic}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </li>
              ) : (
                <li
                  key={`pad-${i}`}
                  aria-hidden
                  className={cn(
                    "min-h-[104px] border-line bg-bg/40",
                    i % 7 !== 6 && "border-r",
                    i < cells.length - 7 && "border-b",
                  )}
                />
              ),
            )}
          </ol>
        </div>

        {/* Mobile: list of the month */}
        <section aria-labelledby="month-list-h" className="md:hidden">
          <h2 id="month-list-h" className="mb-2 text-[14px] font-semibold">
            Scheduled this month
          </h2>
          {inMonth.length === 0 ? (
            <p className="rounded-[10px] border border-line bg-surface p-4 text-[13px] text-muted">
              Nothing has a publish date this month.
            </p>
          ) : (
            <TopicList items={inMonth} canEdit={canEdit} onOpen={select} onApprove={approve} showDate />
          )}
        </section>

        <section aria-labelledby="unscheduled-h">
          <h2 id="unscheduled-h" className="mb-2 text-[14px] font-semibold">
            Not scheduled yet <span className="tabular font-normal text-muted">{unscheduled.length}</span>
          </h2>
          {unscheduled.length === 0 ? (
            <p className="rounded-[10px] border border-line bg-surface p-4 text-[13px] text-muted">
              Every topic here has a date.
            </p>
          ) : (
            <TopicList items={unscheduled} canEdit={canEdit} onOpen={select} onApprove={approve} />
          )}
        </section>
      </div>

      <Drawer
        open={selected !== null}
        onClose={() => select(null)}
        title={selected?.topic ?? "Topic"}
        description={selected ? CONTENT_STATUS_LABEL[selected.status] : undefined}
      >
        {selected ? (
          <TopicDetail topic={selected} canEdit={canEdit} onApprove={() => approve(selected)} />
        ) : null}
      </Drawer>
    </>
  );
}

function TopicList({
  items,
  canEdit,
  onOpen,
  onApprove,
  showDate,
}: {
  items: TopicRow[];
  canEdit: boolean;
  onOpen: (id: string) => void;
  onApprove: (t: TopicRow) => void;
  showDate?: boolean;
}) {
  return (
    <ul className="flex flex-col gap-2">
      {items.map((t) => (
        <li key={t.id} className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-3">
          <button
            type="button"
            data-opener={t.id}
            onClick={() => onOpen(t.id)}
            className="touch-target -m-1 rounded-[8px] p-1 text-left text-[14px] font-medium hover:underline hover:underline-offset-4"
          >
            {t.topic}
          </button>
          {t.target_query ? (
            <p className="flex items-center gap-1.5 text-[13px] text-muted">
              <Search aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{t.target_query}</span>
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <ContentStatusPill status={t.status} />
            {showDate && t.publish_at ? (
              <span className="tabular text-[12px] text-muted">{longDate(t.publish_at)}</span>
            ) : null}
            {canEdit && t.status === "idea" ? (
              <Button size="sm" variant="secondary" className="ml-auto" onClick={() => onApprove(t)}>
                Approve
              </Button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

function TopicDetail({
  topic,
  canEdit,
  onApprove,
}: {
  topic: TopicRow;
  canEdit: boolean;
  onApprove: () => void;
}) {
  return (
    <div className="flex flex-col gap-5 text-[14px]">
      <dl className="grid gap-3">
        <div className="rounded-[8px] border border-line p-3">
          <dt className="text-[13px] text-muted">Search it should rank for</dt>
          <dd className="mt-1">
            {topic.target_query ?? "Not set yet. Rival suggests one after the next scan."}
          </dd>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-[8px] border border-line p-3">
            <dt className="text-[13px] text-muted">Status</dt>
            <dd className="mt-1">
              <ContentStatusPill status={topic.status} />
            </dd>
          </div>
          <div className="rounded-[8px] border border-line p-3">
            <dt className="text-[13px] text-muted">Publish date</dt>
            <dd className="tabular mt-1">
              {topic.publish_at ? longDate(topic.publish_at) : "Not scheduled"}
            </dd>
          </div>
        </div>
        {topic.intent ? (
          <div className="rounded-[8px] border border-line p-3">
            <dt className="text-[13px] text-muted">Reader intent</dt>
            <dd className="mt-1 capitalize">{topic.intent}</dd>
          </div>
        ) : null}
      </dl>
      {topic.status === "idea" ? (
        canEdit ? (
          <div className="flex flex-col gap-2">
            <p className="text-muted">
              Approving lets Scribe draft this topic. The draft comes back to you before anything is
              published.
            </p>
            <Button variant="primary" className="self-start" onClick={onApprove}>
              Approve topic
            </Button>
          </div>
        ) : (
          <p className="text-muted">An owner or admin can approve this idea.</p>
        )
      ) : null}
    </div>
  );
}

export function SuggestTopic({ siteId }: { siteId: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Plus aria-hidden className="size-4" />
        Suggest a topic...
      </Button>
      <Drawer
        open={open}
        onClose={() => {
          setOpen(false);
          setError(null);
        }}
        title="Suggest a topic"
        description="It goes in as an idea. Approve it when you want Scribe to write it."
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            start(async () => {
              const res = await suggestTopic(siteId, {
                topic: String(fd.get("topic") ?? ""),
                targetQuery: String(fd.get("query") ?? ""),
              });
              if (!res.ok) {
                setError(res.error);
                return;
              }
              setOpen(false);
              setError(null);
              toast.show({ message: "Idea added to the calendar." });
              router.refresh();
            });
          }}
        >
          <label className="flex flex-col gap-1.5 text-[13px]">
            <span className="font-medium">Topic</span>
            <input
              name="topic"
              required
              minLength={4}
              maxLength={200}
              placeholder="How long a kitchen redesign takes"
              className="h-10 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] focus:border-line-strong md:text-[14px]"
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px]">
            <span className="font-medium">Search it should rank for (optional)</span>
            <input
              name="query"
              maxLength={200}
              placeholder="kitchen redesign timeline"
              className="h-10 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] focus:border-line-strong md:text-[14px]"
            />
            <span className="text-muted">What a buyer would type into Google or ask an AI assistant.</span>
          </label>
          {error ? (
            <p role="alert" className="text-[13px] text-bad">
              {error}
            </p>
          ) : null}
          <Button type="submit" variant="primary" loading={pending} className="self-start">
            <CalendarClock aria-hidden className="size-4" />
            Add idea
          </Button>
        </form>
      </Drawer>
    </>
  );
}
