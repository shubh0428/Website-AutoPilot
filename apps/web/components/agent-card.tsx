"use client";
import { forwardRef, useRef } from "react";
import Link from "next/link";
import type { AgentMeta } from "@autopilot/core";
import { LAYER_BY_ID } from "@autopilot/core";
import type { AgentEventRow, AgentStatusRow } from "@/lib/rows";
import { AgentGlyph } from "./agent-glyph";
import { NumberTicker } from "./number-ticker";
import { Sparkline } from "./sparkline";
import { StatePill, type DisplayState } from "./state-pill";
import { cn } from "./ui/cn";
import { relativeTime } from "@/lib/format";

const CONNECT_LABEL: Record<string, string> = {
  github: "GitHub",
  vercel: "Vercel",
  gsc: "Search Console",
  ga4: "Google Analytics",
  bing: "Bing",
  gbp: "Business Profile",
  database: "your database",
  wordpress: "WordPress",
  shopify: "Shopify",
  webflow: "Webflow",
  edge: "the edge layer",
  budget: "more budget",
};

export interface AgentCardProps {
  meta: AgentMeta;
  status: AgentStatusRow | undefined;
  displayState: DisplayState;
  recent: AgentEventRow[];
  spark?: number[];
  selected?: boolean;
  isAdmin?: boolean;
  footer?: { model?: string | null; tokens?: number; costUsd?: number };
  connectHref?: string;
  reviewHref?: string;
  onOpen: () => void;
}

export const AgentCard = forwardRef<HTMLDivElement, AgentCardProps>(function AgentCard(
  { meta, status, displayState, recent, spark, selected, isAdmin, footer, connectHref, reviewHref, onOpen },
  ref,
) {
  const layer = LAYER_BY_ID[meta.layer];
  const task =
    status?.current_task_plain ??
    (displayState === "idle" ? "Waiting for the next job" : (recent[0]?.message_plain ?? ""));
  const active = displayState === "working" || displayState === "thinking";
  const progress = status?.progress;
  // Type on only when the task changes while the card is on screen, never on first paint.
  const initialTask = useRef(task);
  const typed = task !== initialTask.current;

  return (
    <div
      ref={ref}
      data-agent={meta.name}
      data-state={displayState}
      className={cn(
        "group relative flex flex-col rounded-[10px] border bg-surface transition-[transform,border-color] duration-200 ease-[var(--ease-out)]",
        "hover:-translate-y-0.5 motion-reduce:hover:translate-y-0",
        selected ? "border-line-strong" : "border-line",
      )}
      style={{ borderTopColor: layer.color, borderTopWidth: 2 }}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 flex-col gap-3 rounded-[10px] p-4 text-left"
      >
        <div className="flex items-start gap-3">
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-[8px] border border-line bg-surface-2",
              active ? "text-accent" : "text-fg",
            )}
          >
            <AgentGlyph name={meta.name} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] leading-5 font-semibold">{meta.name}</span>
            <span className="block truncate text-[13px] leading-5 text-muted">{meta.subtitle}</span>
          </span>
          <StatePill state={displayState} />
        </div>

        <p
          key={task}
          title={task}
          className={cn(
            typed && "type-on",
            "truncate text-[13px] leading-5",
            displayState === "idle" ? "text-muted" : "text-fg",
          )}
        >
          {task}
        </p>

        <div aria-hidden className="relative h-1 overflow-hidden rounded-full bg-surface-2">
          {active && progress != null ? (
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-200 ease-[var(--ease-out)]"
              style={{ width: `${Math.round(Number(progress) * 100)}%` }}
            />
          ) : active ? (
            <span className="shimmer absolute inset-y-0 w-1/3 rounded-full bg-accent/70" />
          ) : null}
        </div>

        <div className="flex items-end justify-between gap-3">
          <dl className="flex gap-4 text-[12px] text-muted">
            <div>
              <dt>Found today</dt>
              <dd className="text-[16px] font-medium text-fg">
                <NumberTicker value={status?.today_found ?? 0} />
              </dd>
            </div>
            <div>
              <dt>Fixed today</dt>
              <dd className="text-[16px] font-medium text-fg">
                <NumberTicker value={status?.today_fixed ?? 0} />
              </dd>
            </div>
          </dl>
          <Sparkline values={spark ?? []} label={`${meta.name} findings and fixes, last 7 days`} />
        </div>
      </button>

      {(status?.last_change ||
        displayState === "blocked" ||
        displayState === "waiting_approval" ||
        displayState === "error") && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-[12px]">
          {displayState === "blocked" && connectHref ? (
            <Link
              href={connectHref}
              className="touch-target inline-flex items-center rounded-[8px] border border-line px-2 py-1 text-fg hover:border-line-strong"
            >
              Connect {CONNECT_LABEL[status?.blocked_by ?? ""] ?? "a key"}
            </Link>
          ) : null}
          {displayState === "waiting_approval" && reviewHref ? (
            <Link
              href={reviewHref}
              className="touch-target inline-flex items-center rounded-[8px] border border-warn/60 px-2 py-1 text-warn hover:bg-warn/10"
            >
              Review
            </Link>
          ) : null}
          {displayState === "error" ? (
            <button
              type="button"
              onClick={onOpen}
              className="touch-target inline-flex items-center rounded-[8px] border border-bad/60 px-2 py-1 text-bad hover:bg-bad/10"
            >
              Details
            </button>
          ) : null}
          {status?.last_change ? (
            status.last_change.href ? (
              <Link
                href={status.last_change.href}
                className="truncate rounded-full bg-surface-2 px-2 py-0.5 text-muted hover:text-fg"
              >
                {status.last_change.label}
              </Link>
            ) : (
              <span className="truncate rounded-full bg-surface-2 px-2 py-0.5 text-muted">
                {status.last_change.label}
              </span>
            )
          ) : null}
        </div>
      )}

      {/* Hover reveals the last 3 events (desktop pointer only) */}
      {recent.length > 0 && (
        <ol className="pointer-events-none absolute inset-x-0 top-full z-20 mt-1 hidden rounded-[10px] border border-line bg-surface-2 p-3 text-[12px] shadow-[var(--shadow-pop)] group-hover:[@media(hover:hover)]:block">
          {recent.slice(0, 3).map((e) => (
            <li key={e.id} className="flex gap-2 py-0.5">
              <span className="tabular shrink-0 font-mono text-muted">{relativeTime(e.created_at)}</span>
              <span className="line-clamp-2 text-fg">{e.message_plain}</span>
            </li>
          ))}
        </ol>
      )}

      {isAdmin && footer ? (
        <div className="flex justify-between border-t border-line px-4 py-2 font-mono text-[12px] text-muted">
          <span className="truncate">{footer.model ?? "No model used today"}</span>
          <span className="tabular">
            {(footer.tokens ?? 0).toLocaleString()} tok, ${(footer.costUsd ?? 0).toFixed(2)}
          </span>
        </div>
      ) : null}
    </div>
  );
});
