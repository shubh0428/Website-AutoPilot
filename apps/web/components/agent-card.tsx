"use client";
import { forwardRef, memo, useRef } from "react";
import Link from "next/link";
import { KeyRound, Pause } from "lucide-react";
import type { AgentMeta, AgentName } from "@autopilot/core";
import { LAYER_BY_ID } from "@autopilot/core/agents";
import type { AgentEventRow, AgentStatusRow } from "@/lib/rows";
import { relativeTime } from "@/lib/format";
import { AgentGlyph } from "./agent-glyph";
import { NumberTicker } from "./number-ticker";
import { Sparkline } from "./sparkline";
import { StatePill, type DisplayState } from "./state-pill";
import { cn } from "./ui/cn";

/**
 * What each missing key is called and what connecting it unlocks. `screen` is where the user fixes it;
 * `action` overrides the default "Connect <label>" link text.
 */
export const BLOCKERS: Record<
  string,
  { label: string; unlocks: string; screen: "connections" | "settings"; action?: string }
> = {
  github: { label: "GitHub", unlocks: "pull requests for code fixes", screen: "connections" },
  vercel: { label: "Vercel", unlocks: "preview deploys and one click rollback", screen: "connections" },
  netlify: { label: "Netlify", unlocks: "preview deploys and one click rollback", screen: "connections" },
  cloudflare: { label: "Cloudflare", unlocks: "preview deploys and edge fixes", screen: "connections" },
  gsc: {
    label: "Search Console",
    unlocks: "clicks, rankings and indexing from Google",
    screen: "connections",
  },
  ga4: { label: "Google Analytics", unlocks: "visits and leads per page", screen: "connections" },
  bing: { label: "Bing Webmaster", unlocks: "Bing rankings and IndexNow pings", screen: "connections" },
  gbp: { label: "Business Profile", unlocks: "reviews and Google Maps updates", screen: "connections" },
  database: { label: "your database", unlocks: "fixes to content stored in tables", screen: "connections" },
  wordpress: { label: "WordPress", unlocks: "publishing page and schema changes", screen: "connections" },
  shopify: { label: "Shopify", unlocks: "publishing product and page changes", screen: "connections" },
  webflow: { label: "Webflow", unlocks: "publishing page and schema changes", screen: "connections" },
  edge: { label: "the edge layer", unlocks: "full pages for bots on locked builders", screen: "connections" },
  sanity: { label: "Sanity", unlocks: "publishing content changes", screen: "connections" },
  contentful: { label: "Contentful", unlocks: "publishing content changes", screen: "connections" },
  strapi: { label: "Strapi", unlocks: "publishing content changes", screen: "connections" },
  dns: { label: "DNS access", unlocks: "the edge layer in front of the site", screen: "connections" },
  email: {
    label: "email delivery",
    unlocks: "reports and approval requests by email",
    screen: "connections",
  },
  whatsapp: {
    label: "WhatsApp",
    unlocks: "reports and approval requests on WhatsApp",
    screen: "connections",
  },
  crm: { label: "your CRM", unlocks: "lead counts per page", screen: "connections" },
  ai_key: {
    label: "an AI assistant key",
    unlocks: "real answers from ChatGPT, Gemini and Perplexity",
    screen: "connections",
  },
  ai_keys: {
    label: "AI assistant keys",
    unlocks: "real answers from ChatGPT, Gemini and Perplexity",
    screen: "connections",
  },
  anthropic: {
    label: "an AI key",
    unlocks: "writing and diagnosis by the thinking agents",
    screen: "settings",
    action: "Open settings",
  },
  // Not a missing key: no automatic fix covers this case, so a person has to make the change.
  coding_agent: {
    label: "a developer",
    unlocks: "this change, once someone makes it by hand",
    screen: "settings",
    action: "See what is needed",
  },
  budget: {
    label: "more daily budget",
    unlocks: "more agent work today",
    screen: "settings",
    action: "Raise the budget",
  },
};

const UNKNOWN_BLOCKER = {
  label: "a key",
  unlocks: "the rest of this agent's work",
  screen: "connections" as const,
};

export const blockerAction = (b: { label: string; action?: string }) => b.action ?? `Connect ${b.label}`;

/** Describes `blocked_by`, which can name one key or several separated by commas ("gbp, ga4"). */
export function blockerFor(key: string | null | undefined) {
  const known = (key ?? "")
    .split(",")
    .map((k) => BLOCKERS[k.trim()])
    .filter((b) => b !== undefined);
  if (known.length <= 1) return known[0] ?? UNKNOWN_BLOCKER;
  return {
    label: known.map((b) => b.label).join(" and "),
    unlocks: known.map((b) => b.unlocks).join(", plus "),
    screen: known[0]!.screen,
  };
}

export interface AgentCardProps {
  meta: AgentMeta;
  status: AgentStatusRow | undefined;
  displayState: DisplayState;
  recent: AgentEventRow[];
  spark?: number[];
  selected?: boolean;
  isAdmin?: boolean;
  footer?: { model: string | null; tokens: number; costUsd: number };
  basePath: string;
  /** Position in the single column mobile list (sorted by activity). Ignored from md up. */
  mobileOrder?: number;
  onOpen: (agent: AgentName) => void;
}

/**
 * One agent on the floor (spec section 23.3). The whole card opens the drawer through a full size button
 * underneath the content; the Review, Connect and Details controls sit above it. Memoised: the floor
 * re-renders on every live update, but a card only repaints when its own props change.
 */
export const AgentCard = memo(
  forwardRef<HTMLDivElement, AgentCardProps>(function AgentCard(
    {
      meta,
      status,
      displayState,
      recent,
      spark,
      selected,
      isAdmin,
      footer,
      basePath,
      mobileOrder = 0,
      onOpen,
    },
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
    const blocker = displayState === "blocked" ? blockerFor(status?.blocked_by) : null;
    const paused = status?.paused ?? false;

    return (
      <div
        ref={ref}
        data-agent={meta.name}
        data-state={displayState}
        className={cn(
          "group relative flex flex-col rounded-[10px] border bg-surface transition-[transform,border-color] duration-200 ease-[var(--ease-out)]",
          "hover:-translate-y-0.5 hover:border-line-strong motion-reduce:hover:translate-y-0",
          "max-md:order-(--m-order)",
          selected ? "border-line-strong" : "border-line",
        )}
        style={
          { borderTopColor: layer.color, borderTopWidth: 2, "--m-order": mobileOrder } as React.CSSProperties
        }
      >
        <button
          type="button"
          onClick={() => onOpen(meta.name)}
          title={task || undefined}
          aria-label={`${meta.name}, ${meta.subtitle}. ${paused ? "Paused" : displayState.replace("_", " ")}. Open details`}
          className="absolute inset-0 rounded-[10px]"
        />

        <div className="pointer-events-none relative flex flex-1 flex-col gap-3 p-4">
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
              <span className="flex min-w-0 items-center gap-2 text-[13px] leading-5 text-muted">
                <span className="truncate">{meta.subtitle}</span>
                {/* Below md there are no layer rows, so the card names its layer. */}
                <span className="inline-flex shrink-0 items-center gap-1 text-[12px] md:hidden">
                  <span aria-hidden className="size-1.5 rounded-full" style={{ background: layer.color }} />
                  {layer.label}
                </span>
              </span>
            </span>
            {paused ? (
              <span className="inline-flex h-6 items-center gap-1 rounded-full border border-line-strong px-2 text-[12px] font-medium text-muted">
                <Pause aria-hidden className="size-3" strokeWidth={2} />
                Paused
              </span>
            ) : (
              <StatePill state={displayState} />
            )}
          </div>

          <p
            key={task}
            className={cn(
              typed && "type-on",
              "truncate text-[13px] leading-5",
              displayState === "idle" || paused ? "text-muted" : "text-fg",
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
            <dl className="flex gap-5 text-[12px] text-muted">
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

          {blocker ? (
            <div className="flex items-start gap-2 rounded-[8px] border border-line bg-surface-2 p-2.5 text-[12px] leading-5">
              <KeyRound aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted" strokeWidth={1.75} />
              <p className="min-w-0 flex-1">
                <span className="text-fg">Missing {blocker.label}.</span>{" "}
                <span className="text-muted">Unlocks {blocker.unlocks}.</span>
              </p>
            </div>
          ) : null}

          {blocker ||
          displayState === "waiting_approval" ||
          displayState === "error" ||
          status?.last_change ? (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              {blocker ? (
                <Link
                  href={`${basePath}/${blocker.screen}`}
                  className="touch-target pointer-events-auto relative inline-flex h-7 items-center rounded-[8px] border border-line-strong px-2.5 font-medium text-fg hover:bg-surface-2"
                >
                  {blockerAction(blocker)}
                </Link>
              ) : null}
              {displayState === "waiting_approval" ? (
                <Link
                  href={`${basePath}/approvals`}
                  className="touch-target pointer-events-auto relative inline-flex h-7 items-center rounded-[8px] border border-warn/60 px-2.5 font-medium text-warn hover:bg-warn/10"
                >
                  Review
                </Link>
              ) : null}
              {displayState === "error" ? (
                <button
                  type="button"
                  onClick={() => onOpen(meta.name)}
                  className="touch-target pointer-events-auto relative inline-flex h-7 items-center rounded-[8px] border border-bad/60 px-2.5 font-medium text-bad hover:bg-bad/10"
                >
                  Details
                </button>
              ) : null}
              {status?.last_change ? (
                status.last_change.href ? (
                  <Link
                    href={status.last_change.href}
                    className="touch-target pointer-events-auto relative inline-flex h-7 max-w-full items-center truncate rounded-full bg-surface-2 px-2.5 text-muted hover:text-fg"
                  >
                    {status.last_change.label}
                  </Link>
                ) : (
                  <span className="truncate rounded-full bg-surface-2 px-2.5 py-1 text-muted">
                    {status.last_change.label}
                  </span>
                )
              ) : null}
            </div>
          ) : null}
        </div>

        {isAdmin ? (
          <div className="pointer-events-none relative flex justify-between gap-3 border-t border-line px-4 py-2 font-mono text-[12px] text-muted">
            <span className="truncate">{footer?.model ?? "No model calls today"}</span>
            <span className="tabular shrink-0">
              {(footer?.tokens ?? 0).toLocaleString("en-US")} tok, ${(footer?.costUsd ?? 0).toFixed(2)}
            </span>
          </div>
        ) : null}

        {/* Hover reveals the last 3 events (pointer devices only). */}
        {recent.length > 0 ? (
          <div
            aria-hidden
            className="pointer-events-none invisible absolute inset-x-0 top-full z-20 mt-1.5 translate-y-1 rounded-[10px] border border-line bg-surface-2 p-3 opacity-0 shadow-[var(--shadow-pop)] transition-[opacity,transform] duration-150 ease-[var(--ease-out)] [@media(hover:hover)]:group-hover:visible [@media(hover:hover)]:group-hover:translate-y-0 [@media(hover:hover)]:group-hover:opacity-100"
          >
            <p className="mb-1.5 text-[12px] text-muted">Last {Math.min(3, recent.length)} events</p>
            <ol className="flex flex-col gap-1.5 text-[12px] leading-4">
              {recent.slice(0, 3).map((e) => (
                <li key={e.id} className="flex gap-2">
                  <span suppressHydrationWarning className="tabular w-7 shrink-0 font-mono text-muted">
                    {relativeTime(e.created_at)}
                  </span>
                  <span className={cn("line-clamp-2", e.kind === "error" ? "text-bad" : "text-fg")}>
                    {e.message_plain}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    );
  }),
);
