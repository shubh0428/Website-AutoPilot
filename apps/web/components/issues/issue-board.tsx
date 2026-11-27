"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Columns3, Rows3, Search } from "lucide-react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import {
  ISSUE_STATUSES,
  SEVERITIES,
  SEVERITY_LABEL,
  STATUS_LABEL,
  TIER_NAMES,
  TIER_SHORT,
  type IssueStatus,
  type IssueView,
} from "./meta";
import { parseQuery, SORT_LABEL, SORTS } from "./query";
import { useEvidencePreview } from "./evidence-preview";
import { IssueDrawer } from "./issue-drawer";
import { IssueKanban } from "./issue-kanban";
import { IssueTable } from "./issue-table";

type UpdateStatuses = (
  siteId: string,
  updates: { id: string; status: IssueStatus }[],
) => Promise<{ ok: boolean; error?: string }>;

interface Change {
  id: string;
  status: IssueStatus;
}

const FILTER_KEYS = ["q", "status", "severity", "family", "tier", "agent"] as const;
const SEARCH_DEBOUNCE_MS = 300;
const control =
  "touch-target h-9 rounded-[8px] border border-line bg-surface-2 px-2.5 text-[16px] text-fg hover:border-line-strong sm:text-[13px]";

const issuesWord = (n: number) => `${n} ${n === 1 ? "issue" : "issues"}`;

export function IssueBoard({
  siteId,
  basePath,
  rows,
  total,
  siteTotal,
  page,
  pageCount,
  pageSize,
  columnTotals,
  columnCap,
  families,
  agents,
  selected: deepLinked,
  canEdit,
  updateStatuses,
}: {
  siteId: string;
  basePath: string;
  rows: IssueView[];
  total: number;
  siteTotal: number;
  page: number;
  pageCount: number;
  pageSize: number;
  columnTotals: Record<IssueStatus, number>;
  columnCap: number;
  families: string[];
  agents: string[];
  selected: IssueView | null;
  canEdit: boolean;
  updateStatuses: UpdateStatuses;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const query = parseQuery(Object.fromEntries(params));
  const { show } = useToast();
  const [pending, startTransition] = useTransition();
  const preview = useEvidencePreview();

  // Optimistic statuses, cleared when fresh rows arrive from the server.
  const [overrides, setOverrides] = useState<Record<string, IssueStatus>>({});
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<IssueStatus | null>(null);
  const [seenRows, setSeenRows] = useState(rows);
  if (seenRows !== rows) {
    setSeenRows(rows);
    setOverrides({});
    setChecked((prev) => new Set(rows.filter((r) => prev.has(r.id)).map((r) => r.id)));
  }
  const statusOf = useCallback((i: IssueView) => overrides[i.id] ?? i.status, [overrides]);

  const [search, setSearch] = useState(query.q);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const hrefWith = useCallback(
    (updates: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [k, v] of Object.entries(updates)) {
        if (v) next.set(k, v);
        else next.delete(k);
      }
      const qs = next.toString();
      return qs ? `${pathname}?${qs}` : pathname;
    },
    [params, pathname],
  );

  const navigate = (updates: Record<string, string | null>) =>
    startTransition(() => router.replace(hrefWith({ page: null, ...updates }), { scroll: false }));

  // The open issue is URL state too, but changing it needs no server round trip.
  const openId = params.get("issue");
  const openIssue = openId
    ? (rows.find((r) => r.id === openId) ?? (deepLinked?.id === openId ? deepLinked : null))
    : null;
  const opener = useRef<HTMLElement | null>(null);
  const setOpen = (id: string | null) => {
    if (id) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    window.history.replaceState(null, "", hrefWith({ issue: id }));
  };
  // The drawer opens without a Radix trigger, so once it has unmounted, hand focus back to the row or card.
  const drawerOpen = !!openIssue;
  useEffect(() => {
    if (drawerOpen || !opener.current) return;
    const el = opener.current;
    opener.current = null;
    const t = setTimeout(() => el.isConnected && el.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, [drawerOpen]);

  const anyFilter = FILTER_KEYS.some((k) => params.get(k));

  async function commit(changes: Change[], previous: Change[], doneMessage: string, undoable: boolean) {
    const target = changes[0]!.status;
    setOverrides((o) => ({ ...o, ...Object.fromEntries(changes.map((c) => [c.id, c.status])) }));
    setBusy(target);
    const res = await updateStatuses(siteId, changes);
    setBusy(null);
    if (!res.ok) {
      setOverrides((o) => ({ ...o, ...Object.fromEntries(previous.map((c) => [c.id, c.status])) }));
      show({ message: res.error ?? "The change did not go through. Try again.", tone: "error" });
      startTransition(() => router.refresh());
      return;
    }
    show({
      message: doneMessage,
      undo: undoable ? () => void commit(previous, changes, "Change undone.", false) : undefined,
    });
    startTransition(() => router.refresh());
  }

  function setStatus(issues: IssueView[], target: IssueStatus) {
    const affected = issues.filter((i) => statusOf(i) !== target);
    if (!affected.length) {
      show({ message: `Those issues are already ${STATUS_LABEL[target].toLowerCase()}.` });
      return;
    }
    const changes = affected.map((i) => ({ id: i.id, status: target }));
    const previous = affected.map((i) => ({ id: i.id, status: statusOf(i) }));
    setChecked(new Set());
    const n = issuesWord(affected.length);
    void commit(
      changes,
      previous,
      target === "wont_fix" ? `${n} marked as won't fix.` : `${n} reopened.`,
      true,
    );
  }

  const selectedRows = useMemo(() => rows.filter((r) => checked.has(r.id)), [rows, checked]);
  const first = total ? (page - 1) * pageSize + 1 : 0;
  const last = Math.min(total, page * pageSize);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-0 flex-1 basis-60">
            <span className="sr-only">Search issues</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted"
            />
            <input
              type="search"
              value={search}
              placeholder="Search titles, problem types and pages"
              onChange={(e) => {
                const v = e.target.value;
                setSearch(v);
                clearTimeout(searchTimer.current);
                searchTimer.current = setTimeout(() => navigate({ q: v.trim() || null }), SEARCH_DEBOUNCE_MS);
              }}
              className={cn(control, "w-full pl-9 placeholder:text-muted")}
            />
          </label>
          <div
            role="group"
            aria-label="View"
            className="inline-flex rounded-[8px] border border-line bg-surface p-0.5"
          >
            {(
              [
                ["table", "Table", Rows3],
                ["kanban", "Board", Columns3],
              ] as const
            ).map(([view, label, Icon]) => (
              <button
                key={view}
                type="button"
                aria-pressed={query.view === view}
                onClick={() => navigate({ view: view === "table" ? null : view })}
                className={cn(
                  "touch-target inline-flex h-8 items-center gap-1.5 rounded-[6px] px-2.5 text-[13px] font-medium",
                  query.view === view ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
                )}
              >
                <Icon aria-hidden className="size-4" strokeWidth={1.75} />
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Status"
            value={query.status ?? ""}
            onChange={(e) => navigate({ status: e.target.value || null })}
            className={control}
          >
            <option value="">Any status</option>
            {ISSUE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          <select
            aria-label="Severity"
            value={query.severity ?? ""}
            onChange={(e) => navigate({ severity: e.target.value || null })}
            className={control}
          >
            <option value="">Any severity</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {SEVERITY_LABEL[s]}
              </option>
            ))}
          </select>
          <select
            aria-label="Problem family"
            value={query.family ?? ""}
            onChange={(e) => navigate({ family: e.target.value || null })}
            className={control}
          >
            <option value="">Every family</option>
            {families.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <select
            aria-label="Tier"
            value={query.tier ?? ""}
            onChange={(e) => navigate({ tier: e.target.value || null })}
            className={control}
          >
            <option value="">Any tier</option>
            {TIER_NAMES.map((t) => (
              <option key={t} value={t}>
                {TIER_SHORT[t]}
              </option>
            ))}
          </select>
          <select
            aria-label="Owner agent"
            value={query.agent ?? ""}
            onChange={(e) => navigate({ agent: e.target.value || null })}
            className={control}
          >
            <option value="">Every agent</option>
            {agents.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort"
            value={query.sort}
            onChange={(e) => navigate({ sort: e.target.value === "severity" ? null : e.target.value })}
            className={control}
          >
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {SORT_LABEL[s]}
              </option>
            ))}
          </select>
          {anyFilter ? (
            <Button
              variant="ghost"
              onClick={() => {
                setSearch("");
                navigate(Object.fromEntries(FILTER_KEYS.map((k) => [k, null])));
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
        <p aria-live="polite" className={cn("tabular text-[13px] text-muted", pending && "opacity-60")}>
          {query.view === "table" && total > pageSize
            ? `${first} to ${last} of ${issuesWord(total)}`
            : `${issuesWord(total)}${anyFilter ? " match" : ""}`}
        </p>
        {canEdit && query.view === "table" && rows.length ? (
          selectedRows.length ? (
            <div role="group" aria-label="Bulk actions" className="flex flex-wrap items-center gap-2">
              <span className="tabular text-[13px] font-medium">{selectedRows.length} selected</span>
              <Button
                size="sm"
                loading={busy === "wont_fix"}
                onClick={() => setStatus(selectedRows, "wont_fix")}
              >
                Mark as won&apos;t fix
              </Button>
              <Button size="sm" loading={busy === "open"} onClick={() => setStatus(selectedRows, "open")}>
                Reopen
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setChecked(new Set())}>
                Clear selection
              </Button>
            </div>
          ) : (
            <p className="text-[13px] text-muted">
              Select issues to mark them as won&apos;t fix or reopen them.
            </p>
          )
        ) : null}
      </div>

      <div className={cn("transition-opacity duration-150", pending && "opacity-60")}>
        {siteTotal === 0 ? (
          <div className="rounded-[10px] border border-dashed border-line-strong p-6">
            <p className="text-[14px] font-medium">No issues yet</p>
            <p className="mt-1 text-[13px] text-muted">
              The first full scan fills this board. Scout, Lens and the diagnosers each add what they find,
              with evidence and an owner agent.
            </p>
          </div>
        ) : total === 0 ? (
          <div className="rounded-[10px] border border-dashed border-line-strong p-6">
            <p className="text-[14px] font-medium">No issues match these filters</p>
            <p className="mt-1 text-[13px] text-muted">Try another status or family, or clear the filters.</p>
          </div>
        ) : query.view === "kanban" ? (
          <IssueKanban
            rows={rows}
            statusOf={statusOf}
            columnTotals={columnTotals}
            columnCap={columnCap}
            onOpen={(i) => setOpen(i.id)}
            preview={preview}
          />
        ) : (
          <IssueTable
            rows={rows}
            statusOf={statusOf}
            canEdit={canEdit}
            selected={checked}
            onToggle={(id, on) =>
              setChecked((prev) => {
                const next = new Set(prev);
                if (on) next.add(id);
                else next.delete(id);
                return next;
              })
            }
            onToggleAll={(on) => setChecked(on ? new Set(rows.map((r) => r.id)) : new Set())}
            onOpen={(i) => setOpen(i.id)}
            preview={preview}
          />
        )}
      </div>

      {query.view === "table" && pageCount > 1 ? (
        <nav aria-label="Pages" className="flex items-center justify-between gap-3">
          <p className="tabular text-[13px] text-muted">
            Page {page} of {pageCount}
          </p>
          <div className="flex gap-2">
            <PageLink
              href={
                page > 1 ? hrefWith({ page: page - 1 === 1 ? null : String(page - 1), issue: null }) : null
              }
            >
              <ChevronLeft aria-hidden className="size-4" />
              Previous
            </PageLink>
            <PageLink href={page < pageCount ? hrefWith({ page: String(page + 1), issue: null }) : null}>
              Next
              <ChevronRight aria-hidden className="size-4" />
            </PageLink>
          </div>
        </nav>
      ) : null}

      {preview.node}
      <IssueDrawer
        issue={openIssue}
        status={openIssue ? statusOf(openIssue) : null}
        basePath={basePath}
        canEdit={canEdit}
        busy={busy !== null}
        onClose={() => setOpen(null)}
        onSetStatus={(issue, status) => setStatus([issue], status)}
      />
    </div>
  );
}

function PageLink({ href, children }: { href: string | null; children: React.ReactNode }) {
  const cls =
    "touch-target inline-flex h-9 items-center gap-1 rounded-[8px] border border-line px-3 text-[13px] font-medium";
  if (!href)
    return (
      <span aria-disabled="true" className={cn(cls, "text-muted opacity-50")}>
        {children}
      </span>
    );
  return (
    <Link href={href} scroll={false} className={cn(cls, "bg-surface-2 hover:border-line-strong")}>
      {children}
    </Link>
  );
}
