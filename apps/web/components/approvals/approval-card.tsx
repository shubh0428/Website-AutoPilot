"use client";
import { forwardRef } from "react";
import Link from "next/link";
import { CheckCircle2, ChevronDown, ExternalLink, GitPullRequest, XCircle } from "lucide-react";
import { AgentGlyph } from "@/components/agent-glyph";
import { DiffViewer } from "@/components/diff-viewer";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { relativeTime } from "@/lib/format";
import { FixMetricsView } from "./fix-metrics";
import { TierChip } from "./tier-chip";
import { TIER_TONE, type PendingApproval } from "./types";

const prLabel = (url: string) => {
  const n = url.match(/\/pull\/(\d+)/)?.[1];
  return n ? `Pull request #${n}` : "Pull request";
};

export interface ApprovalCardProps {
  item: PendingApproval;
  basePath: string;
  active: boolean;
  expanded: boolean;
  canDecide: boolean;
  onFocusCard: () => void;
  onApprove: () => void;
  onReject: () => void;
  onToggle: () => void;
}

export const ApprovalCard = forwardRef<HTMLElement, ApprovalCardProps>(function ApprovalCard(
  { item, basePath, active, expanded, canDecide, onFocusCard, onApprove, onReject, onToggle },
  ref,
) {
  const titleId = `approval-${item.id}-title`;
  const detailsId = `approval-${item.id}-details`;
  const { checks, passed, summary } = item.judge;
  const passedCount = checks.filter((c) => c.passed).length;
  const additions = item.files.reduce((s, f) => s + f.additions, 0);
  const deletions = item.files.reduce((s, f) => s + f.deletions, 0);
  const waited = relativeTime(item.createdAt);

  return (
    <article
      ref={ref}
      tabIndex={0}
      aria-labelledby={titleId}
      data-approval-card={item.id}
      onFocus={onFocusCard}
      className={cn(
        "rounded-[10px] border border-t-2 bg-surface p-4 transition-colors duration-150",
        TIER_TONE[item.tier].top,
        active ? "border-x-line-strong border-b-line-strong" : "border-x-line border-b-line",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <TierChip tier={item.tier} />
        <span className="inline-flex items-center gap-1.5 text-[13px] text-muted">
          <AgentGlyph name={item.agent} size={16} />
          <span className="font-medium text-fg">{item.agent}</span>
          {item.files.length ? "proposed a code change" : "proposed a change"}
        </span>
        <span className="tabular ml-auto text-[12px] text-muted" suppressHydrationWarning>
          {waited === "now" ? "Just now" : `Waiting ${waited}`}
        </span>
      </div>

      <h2 id={titleId} className="mt-3 text-[16px] leading-6 font-semibold text-balance">
        {item.title || "Untitled change"}
      </h2>
      {item.why ? <p className="mt-1 max-w-[72ch] text-[14px] text-muted">{item.why}</p> : null}

      <ul className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <li className="inline-flex items-center gap-1.5">
          {passed === false ? (
            <XCircle aria-hidden className="size-4 text-bad" strokeWidth={1.75} />
          ) : (
            <CheckCircle2 aria-hidden className="size-4 text-ok" strokeWidth={1.75} />
          )}
          {checks.length
            ? `Judge: ${passedCount} of ${checks.length} ${checks.length === 1 ? "check" : "checks"} passed on the preview`
            : (summary ?? "Judge has not reported yet")}
        </li>
        {item.files.length ? (
          <li className="tabular font-mono text-[12px] text-muted">
            {item.files.length} {item.files.length === 1 ? "file" : "files"}{" "}
            <span className="text-ok">+{additions}</span> <span className="text-bad">-{deletions}</span>
          </li>
        ) : null}
        {item.prUrl ? (
          <li>
            <a
              href={item.prUrl}
              target="_blank"
              rel="noreferrer"
              className="touch-target inline-flex h-6 items-center gap-1.5 rounded-[8px] text-fg underline-offset-4 hover:underline"
            >
              <GitPullRequest aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
              {prLabel(item.prUrl)}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ) : null}
        {item.previewUrl ? (
          <li>
            <a
              href={item.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="touch-target inline-flex h-6 items-center gap-1.5 rounded-[8px] text-fg underline-offset-4 hover:underline"
            >
              <ExternalLink aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
              Preview
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </li>
        ) : null}
        <li>
          <Link
            href={`${basePath}/changes/${item.fixId}`}
            className="touch-target inline-flex h-6 items-center rounded-[8px] text-muted underline-offset-4 hover:text-fg hover:underline"
          >
            Mission view
          </Link>
        </li>
      </ul>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {canDecide ? (
          <>
            <Button variant="primary" onClick={onApprove} aria-keyshortcuts="A">
              Approve
            </Button>
            <Button variant="secondary" onClick={onReject} aria-keyshortcuts="R">
              Reject...
            </Button>
          </>
        ) : null}
        <Button
          variant="ghost"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={detailsId}
          aria-keyshortcuts="E"
        >
          <ChevronDown
            aria-hidden
            className={cn("size-4 transition-transform duration-150", expanded && "rotate-180")}
            strokeWidth={1.75}
          />
          {expanded ? "Hide details" : "Show details"}
        </Button>
      </div>

      <div id={detailsId} hidden={!expanded} className="mt-4 border-t border-line pt-4">
        {expanded ? (
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-6">
              <FixMetricsView before={item.before} after={item.after} title={item.title} />
              <section aria-label="Judge checks" className="flex flex-col gap-2">
                <h3 className="text-[13px] font-medium">Judge checks</h3>
                {checks.length ? (
                  <ul className="flex flex-col gap-2 text-[13px]">
                    {checks.map((c) => (
                      <li key={c.name} className="flex items-start gap-2">
                        {c.passed ? (
                          <CheckCircle2
                            aria-hidden
                            className="mt-0.5 size-4 shrink-0 text-ok"
                            strokeWidth={1.75}
                          />
                        ) : (
                          <XCircle
                            aria-hidden
                            className="mt-0.5 size-4 shrink-0 text-bad"
                            strokeWidth={1.75}
                          />
                        )}
                        <span className="sr-only">{c.passed ? "Passed: " : "Failed: "}</span>
                        <span className="min-w-0">
                          <span className="font-medium">{c.name}</span>
                          {c.before != null || c.after != null ? (
                            <span className="tabular ml-2 font-mono text-[12px] text-muted">
                              {String(c.before ?? "?")} to {String(c.after ?? "?")}
                            </span>
                          ) : null}
                          {c.detailPlain ? <span className="block text-muted">{c.detailPlain}</span> : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[13px] text-muted">
                    {summary ?? "Judge has not tested this change yet."}
                  </p>
                )}
              </section>
            </div>
            <section aria-label="What changed" className="flex min-w-0 flex-col gap-2">
              <h3 className="text-[13px] font-medium">What changed</h3>
              <DiffViewer files={item.files} defaultOpen />
            </section>
          </div>
        ) : null}
      </div>
    </article>
  );
});
