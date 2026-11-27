"use client";
import { ISSUE_STATUSES, pagePath, STATUS_LABEL, type IssueStatus, type IssueView } from "./meta";
import { OwnerAgent, SeverityBadge, TierMark } from "./parts";
import type { EvidencePreview } from "./evidence-preview";

/** One column per status; cards open the issue drawer. Scrolls sideways on small screens. */
export function IssueKanban({
  rows,
  statusOf,
  columnTotals,
  columnCap,
  onOpen,
  preview,
}: {
  rows: IssueView[];
  statusOf: (issue: IssueView) => IssueStatus;
  columnTotals: Record<IssueStatus, number>;
  columnCap: number;
  onOpen: (issue: IssueView) => void;
  preview: EvidencePreview;
}) {
  const columns = Object.fromEntries(ISSUE_STATUSES.map((s) => [s, [] as IssueView[]])) as Record<
    IssueStatus,
    IssueView[]
  >;
  for (const r of rows) columns[statusOf(r)].push(r);

  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2 md:-mx-6 md:px-6">
      <ul
        aria-label="Issues by status"
        className="grid w-max auto-cols-[264px] grid-flow-col gap-3 xl:w-auto xl:auto-cols-[minmax(0,1fr)]"
      >
        {ISSUE_STATUSES.map((status) => {
          const cards = columns[status];
          const total = Math.max(columnTotals[status], cards.length);
          return (
            <li
              key={status}
              aria-labelledby={`col-${status}`}
              className="flex min-w-0 flex-col rounded-[10px] border border-line bg-surface/60"
            >
              <h2
                id={`col-${status}`}
                className="flex items-center justify-between gap-2 border-b border-line px-3 py-2.5 text-[13px] font-semibold"
              >
                {STATUS_LABEL[status]}
                <span className="tabular font-mono text-[12px] font-normal text-muted">{total}</span>
              </h2>
              {cards.length ? (
                <ul className="flex flex-col gap-2 p-2">
                  {cards.map((issue) => (
                    <li key={issue.id}>
                      <button
                        type="button"
                        onClick={() => {
                          preview.hide();
                          onOpen(issue);
                        }}
                        onKeyDown={(e) => e.key === "Escape" && preview.hide()}
                        {...preview.bind(issue)}
                        className="flex w-full flex-col gap-2 rounded-[8px] border border-line bg-surface p-3 text-left transition-[border-color] duration-150 hover:border-line-strong"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <SeverityBadge severity={issue.severity} />
                          <TierMark tier={issue.tier} className="text-[12px] text-muted" />
                        </span>
                        <span data-preview-anchor className="line-clamp-3 text-[13px] leading-5 font-medium">
                          {issue.title}
                        </span>
                        <span className="flex items-center justify-between gap-2 text-[12px] text-muted">
                          <OwnerAgent owner={issue.owner} name={issue.ownerName} className="text-[12px]" />
                          <span className="truncate font-mono">{pagePath(issue.pageUrl)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                  {total > cards.length ? (
                    <li className="px-1 py-1 text-[12px] text-muted">
                      Showing {columnCap} of {total}. Use the table to see the rest.
                    </li>
                  ) : null}
                </ul>
              ) : (
                <p className="p-3 text-[12px] text-muted">Nothing here.</p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
