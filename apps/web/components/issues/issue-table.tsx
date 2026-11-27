"use client";
import { useEffect, useRef } from "react";
import { Check, Minus } from "lucide-react";
import { cn } from "@/components/ui/cn";
import { pagePath, shortDate, type IssueStatus, type IssueView } from "./meta";
import { OwnerAgent, SeverityBadge, StatusBadge, TierMark } from "./parts";
import type { EvidencePreview } from "./evidence-preview";

export function Checkbox({
  checked,
  indeterminate = false,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <label
      className="touch-target relative inline-grid size-6 cursor-pointer place-items-center"
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <input
        ref={ref}
        type="checkbox"
        aria-label={label}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="peer absolute inset-0 m-0 size-full cursor-pointer opacity-0"
      />
      <span
        aria-hidden
        className={cn(
          "grid size-4 place-items-center rounded-[4px] border text-accent-ink transition-colors duration-150",
          "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent",
          checked || indeterminate ? "border-accent bg-accent" : "border-line-strong bg-surface-2",
        )}
      >
        {checked ? (
          <Check className="size-3" strokeWidth={3} />
        ) : indeterminate ? (
          <Minus className="size-3" strokeWidth={3} />
        ) : null}
      </span>
    </label>
  );
}

/** Rows are focusable: Enter opens the issue, Space selects it, arrow keys move between rows. */
export function IssueTable({
  rows,
  statusOf,
  canEdit,
  selected,
  onToggle,
  onToggleAll,
  onOpen,
  preview,
}: {
  rows: IssueView[];
  statusOf: (issue: IssueView) => IssueStatus;
  canEdit: boolean;
  selected: ReadonlySet<string>;
  onToggle: (id: string, on: boolean) => void;
  onToggleAll: (on: boolean) => void;
  onOpen: (issue: IssueView) => void;
  preview: EvidencePreview;
}) {
  const selectedOnPage = rows.filter((r) => selected.has(r.id)).length;

  const onRowKey = (e: React.KeyboardEvent<HTMLTableRowElement>, issue: IssueView) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") {
      e.preventDefault();
      preview.hide();
      onOpen(issue);
    } else if (e.key === " " && canEdit) {
      e.preventDefault();
      onToggle(issue.id, !selected.has(issue.id));
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next =
        e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling;
      (next as HTMLElement | null)?.focus();
    } else if (e.key === "Escape") {
      preview.hide();
    }
  };

  const th = "px-3 py-2.5 font-medium whitespace-nowrap";
  return (
    <div className="overflow-hidden rounded-[10px] border border-line bg-surface">
      <table className="w-full border-collapse text-left text-[13px]">
        <caption className="sr-only">
          Issues. Press Enter on a row to open it{canEdit ? ", Space to select it" : ""}.
        </caption>
        <thead className="border-b border-line text-[12px] text-muted">
          <tr>
            {canEdit ? (
              <th scope="col" className="w-10 py-2 pr-1 pl-3">
                <Checkbox
                  label="Select every issue on this page"
                  checked={rows.length > 0 && selectedOnPage === rows.length}
                  indeterminate={selectedOnPage > 0 && selectedOnPage < rows.length}
                  onChange={onToggleAll}
                />
              </th>
            ) : null}
            <th scope="col" className={cn(th, "hidden md:table-cell")}>
              Severity
            </th>
            <th scope="col" className={cn(th, "w-full")}>
              Issue
            </th>
            <th scope="col" className={cn(th, "hidden lg:table-cell")}>
              Problem type
            </th>
            <th scope="col" className={cn(th, "hidden lg:table-cell")}>
              Page
            </th>
            <th scope="col" className={cn(th, "hidden md:table-cell")}>
              Owner
            </th>
            <th scope="col" className={cn(th, "hidden md:table-cell")}>
              Tier
            </th>
            <th scope="col" className={th}>
              Status
            </th>
            <th scope="col" className={cn(th, "hidden xl:table-cell")}>
              First seen
            </th>
            <th scope="col" className={cn(th, "hidden xl:table-cell")}>
              Last seen
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((issue) => {
            const isSelected = selected.has(issue.id);
            const status = statusOf(issue);
            return (
              <tr
                key={issue.id}
                tabIndex={0}
                onClick={() => {
                  preview.hide();
                  onOpen(issue);
                }}
                onKeyDown={(e) => onRowKey(e, issue)}
                {...preview.bind(issue)}
                className={cn(
                  "cursor-pointer border-b border-line align-top outline-offset-[-2px] last:border-b-0",
                  isSelected ? "bg-surface-2" : "hover:bg-surface-2/60",
                )}
              >
                {canEdit ? (
                  <td className="py-2.5 pr-1 pl-3">
                    <Checkbox
                      label={`Select: ${issue.title}`}
                      checked={isSelected}
                      onChange={(on) => onToggle(issue.id, on)}
                    />
                  </td>
                ) : null}
                <td className="hidden px-3 py-3 md:table-cell">
                  <SeverityBadge severity={issue.severity} />
                </td>
                <td className="min-w-0 px-3 py-3">
                  <p
                    data-preview-anchor
                    className="line-clamp-2 max-w-[68ch] text-[14px] leading-5 font-medium"
                  >
                    {issue.title}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted lg:hidden">
                    <SeverityBadge severity={issue.severity} className="md:hidden" />
                    <span className="font-mono">{issue.ruleId}</span>
                    <span className="font-mono break-all">{pagePath(issue.pageUrl)}</span>
                    <OwnerAgent
                      owner={issue.owner}
                      name={issue.ownerName}
                      className="text-[12px] md:hidden"
                    />
                  </p>
                </td>
                <td className="hidden px-3 py-3 lg:table-cell">
                  <p className="font-mono text-[12px]">{issue.ruleId}</p>
                  <p className="text-[12px] whitespace-nowrap text-muted">{issue.family}</p>
                </td>
                <td className="hidden px-3 py-3 lg:table-cell">
                  <p
                    className="max-w-[180px] truncate font-mono text-[12px] text-muted"
                    title={issue.pageUrl ?? undefined}
                  >
                    {pagePath(issue.pageUrl)}
                  </p>
                </td>
                <td className="hidden px-3 py-3 md:table-cell">
                  <OwnerAgent owner={issue.owner} name={issue.ownerName} />
                </td>
                <td className="hidden px-3 py-3 md:table-cell">
                  <TierMark tier={issue.tier} />
                </td>
                <td className="px-3 py-3">
                  <StatusBadge status={status} />
                </td>
                <td className="tabular hidden px-3 py-3 whitespace-nowrap text-muted xl:table-cell">
                  {shortDate(issue.firstSeenAt)}
                </td>
                <td className="tabular hidden px-3 py-3 whitespace-nowrap text-muted xl:table-cell">
                  {shortDate(issue.lastSeenAt)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
