"use client";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, Check, ChevronRight, CircleAlert, Copy, Pause, Play } from "lucide-react";
import type { AgentName } from "@autopilot/core";
import { clockTime, toMs } from "@/lib/format";
import type { AgentEventRow } from "@/lib/rows";
import { AgentGlyph } from "../agent-glyph";
import { cn } from "../ui/cn";
import { FILTERS, matchesFilter, rowsToText, toConsoleRow, type ConsoleRow, type FilterId } from "./model";
import { narrate, type Narration, type NarratorStatus } from "./narrate";
import { useAgentEvents, type ConnectionState } from "./use-agent-events";

/** Rows kept in memory, and the most the log draws at once. */
const MAX_ROWS = 200;
const VISIBLE_ROWS = 120;
const BOTTOM_SLACK = 32;
const COPY_RESET_MS = 2500;
const CLOCK_MS = 30_000;

export interface LiveConsoleProps {
  siteId: string;
  /** Last 60 events from the server, newest first. */
  initialEvents: AgentEventRow[];
  /** Pass the live list when the page already subscribes, so the page keeps one subscription. */
  events?: AgentEventRow[];
  live?: ConnectionState;
  /** Agent cards the page already tracks, so the narrator can say who is working. */
  statuses?: NarratorStatus[];
  title?: string;
  className?: string;
  /** Height of the scrolling log. */
  logClassName?: string;
  onSelectAgent?: (agent: AgentName) => void;
}

export function LiveConsole({
  siteId,
  initialEvents,
  events: given,
  live: givenLive,
  statuses,
  title = "Live console",
  className,
  logClassName = "max-h-[360px]",
  onSelectAgent,
}: LiveConsoleProps) {
  const owned = useAgentEvents({
    siteId,
    initial: initialEvents,
    max: MAX_ROWS,
    enabled: given === undefined,
  });
  const events = given ?? owned.events;
  const live = givenLive ?? owned.live;
  const instanceId = useId();

  // Rows are mapped once per event: the list is rebuilt every batch, so keep the same objects for
  // events that did not change and the memoised rows below do not re-render.
  const rowCache = useRef(new Map<string, ConsoleRow>());
  const rows = useMemo(() => {
    const next = new Map<string, ConsoleRow>();
    const mapped = events.map((e) => {
      const row = rowCache.current.get(e.id) ?? toConsoleRow(e);
      next.set(e.id, row);
      return row;
    });
    rowCache.current = next;
    return mapped;
  }, [events]);
  const [filter, setFilter] = useState<FilterId>("all");
  const [paused, setPaused] = useState(false);
  // While the stream is paused the owner keeps reading the rows that were on screen.
  const [held, setHeld] = useState<ConsoleRow[]>(rows);
  useEffect(() => {
    if (!paused) setHeld(rows);
  }, [paused, rows]);
  // How many steps arrived while the stream is on hold. Counting ids, not lengths: the list is capped.
  const waiting = useMemo(() => {
    if (!paused) return 0;
    const newest = held[0]?.id;
    if (!newest) return rows.length;
    const at = rows.findIndex((r) => r.id === newest);
    return at < 0 ? rows.length : at;
  }, [paused, rows, held]);

  const visible = useMemo(
    () =>
      held
        .filter((r) => matchesFilter(r, filter))
        .slice(0, VISIBLE_ROWS)
        .reverse(),
    [held, filter],
  );

  // Times are compared on the client only: the server does not know what "now" is for this reader.
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(t);
  }, []);
  const narration = useMemo(
    () => narrate({ rows: held, statuses, now: now ?? toMs(held[0]?.at) }),
    [held, statuses, now],
  );

  const scroller = useRef<HTMLDivElement>(null);
  const [atBottom, setAtBottom] = useState(true);
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_SLACK);
  }, []);
  useEffect(() => {
    const el = scroller.current;
    if (el && atBottom) el.scrollTop = el.scrollHeight;
  }, [visible, atBottom]);
  const jumpToNewest = () => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
    setAtBottom(true);
  };

  // Stays 0 until the console is on screen, so the rows that came with the page do not all animate.
  const mountedAt = useRef<number>(0);
  useEffect(() => {
    mountedAt.current = Date.now();
  }, []);

  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rowsToText(visible));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied("idle"), COPY_RESET_MS);
  };

  // One instance can sit in the side panel while another opens in the drawer: ids must not clash.
  const headingId = `console-h-${instanceId}`;
  return (
    <section
      aria-labelledby={headingId}
      data-live-console
      className={cn("flex min-h-0 flex-col rounded-[10px] border border-line bg-surface", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 id={headingId} className="text-[14px] font-semibold">
          {title}
        </h2>
        <p className="flex items-center gap-2 text-[13px] text-muted">
          <span aria-hidden className="relative flex size-2">
            {live === "live" && !paused ? (
              <span className="live-ping absolute inset-0 rounded-full bg-accent" />
            ) : null}
            <span
              className={cn(
                "relative size-2 rounded-full",
                live === "live" && !paused ? "bg-accent" : "bg-muted",
              )}
            />
          </span>
          {paused
            ? waiting
              ? `On hold, ${waiting} new`
              : "On hold"
            : live === "live"
              ? "Live"
              : live === "offline"
                ? "Reconnecting"
                : "Connecting"}
        </p>
      </div>

      <Narrator narration={narration} />

      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <div role="group" aria-label="Filter the log" className="flex flex-wrap items-center gap-1">
          {FILTERS.map((f) => {
            const on = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={on}
                title={f.hint}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "touch-target inline-flex h-7 items-center rounded-full border px-2 text-[12px] font-medium",
                  "transition-colors duration-150",
                  on
                    ? "border-accent/60 bg-accent/10 text-fg"
                    : "border-line text-muted hover:border-line-strong hover:text-fg",
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={paused}
            onClick={() => setPaused((p) => !p)}
            className="touch-target inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2 text-[12px] font-medium text-muted hover:border-line-strong hover:text-fg"
          >
            {paused ? <Play aria-hidden className="size-3.5" /> : <Pause aria-hidden className="size-3.5" />}
            {paused ? "Start again" : "Hold"}
          </button>
          <button
            type="button"
            onClick={copy}
            className="touch-target inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2 text-[12px] font-medium text-muted hover:border-line-strong hover:text-fg"
          >
            {copied === "done" ? (
              <Check aria-hidden className="size-3.5" />
            ) : (
              <Copy aria-hidden className="size-3.5" />
            )}
            {copied === "done" ? "Copied" : copied === "failed" ? "Could not copy" : "Copy log"}
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        <div
          ref={scroller}
          onScroll={onScroll}
          tabIndex={0}
          role="group"
          aria-label="Step by step log, newest at the bottom"
          className={cn("min-h-0 overflow-y-auto px-4 py-2", logClassName)}
        >
          {visible.length ? (
            <ol className="flex flex-col">
              {visible.map((row) => (
                <LogRow
                  key={row.id}
                  row={row}
                  fresh={mountedAt.current > 0 && toMs(row.at) > mountedAt.current}
                  onSelectAgent={onSelectAgent}
                />
              ))}
            </ol>
          ) : (
            <p className="py-6 text-[13px] text-muted">
              {filter === "all"
                ? "Nothing yet. Each step shows up here as it happens, with the service it touched."
                : "No steps of this kind yet. Pick All to see everything."}
            </p>
          )}
        </div>
        {!atBottom ? (
          <button
            type="button"
            onClick={jumpToNewest}
            className="absolute right-4 bottom-3 inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface-2 px-3 text-[13px] font-medium shadow-[var(--shadow-pop)]"
          >
            <ArrowDown aria-hidden className="size-3.5" />
            Jump to newest
          </button>
        ) : null}
      </div>
    </section>
  );
}

function Narrator({ narration }: { narration: Narration }) {
  const { agent, headline, secondary, busy } = narration;
  return (
    <div className="flex items-start gap-3 border-b border-line px-4 py-3">
      <span
        className={cn(
          "relative grid size-10 shrink-0 place-items-center rounded-full border",
          busy ? "border-accent/50 text-accent" : "border-line text-muted",
        )}
      >
        {busy ? <span aria-hidden className="live-ping absolute inset-0 rounded-full bg-accent/25" /> : null}
        <AgentGlyph name={agent} size={20} />
      </span>
      <div aria-live="polite" className="min-w-0 flex-1">
        <p key={headline} className="console-swap text-[14px] leading-5 font-medium text-balance">
          {headline}
        </p>
        <p key={secondary} className="console-swap mt-0.5 text-[13px] leading-5 text-muted">
          {secondary}
        </p>
      </div>
    </div>
  );
}

const TONE_ROW: Record<ConsoleRow["tone"], string> = {
  quiet: "border-transparent",
  normal: "border-transparent",
  highlight: "border-accent/60 bg-accent/5",
  error: "border-bad/70 bg-bad/5",
};
// A failed step is marked by the red edge, tint and icon. The sentence itself stays in the body colour:
// red body text on the dark background does not reach the 4.5:1 contrast the self check requires.
const TONE_TEXT: Record<ConsoleRow["tone"], string> = {
  quiet: "text-muted",
  normal: "text-fg",
  highlight: "text-fg",
  error: "font-medium text-fg",
};

const LogRow = memo(function LogRow({
  row,
  fresh,
  onSelectAgent,
}: {
  row: ConsoleRow;
  fresh: boolean;
  onSelectAgent?: (agent: AgentName) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li
      data-kind={row.kind}
      data-tone={row.tone}
      className={cn(
        "grid grid-cols-[auto_1fr] gap-x-3 border-l-2 border-b border-b-line py-2 pl-2 last:border-b-0",
        TONE_ROW[row.tone],
        fresh ? "console-row-in" : null,
      )}
    >
      <time
        suppressHydrationWarning
        dateTime={row.at}
        className="tabular pt-0.5 font-mono text-[12px] text-muted"
      >
        {clockTime(row.at)}
      </time>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {onSelectAgent ? (
            <button
              type="button"
              onClick={() => onSelectAgent(row.agent)}
              className="touch-target -mx-1 inline-flex h-6 items-center gap-1.5 rounded-[6px] px-1 text-[13px] font-medium hover:text-accent"
            >
              <AgentGlyph name={row.agent} size={14} />
              {row.agent}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium">
              <AgentGlyph name={row.agent} size={14} />
              {row.agent}
            </span>
          )}
          {row.connector ? (
            <span
              data-connector
              className="inline-flex h-5 items-center rounded-full border border-line bg-surface-2 px-2 text-[12px] text-muted"
            >
              {row.connector}
            </span>
          ) : null}
          {row.ms !== undefined ? (
            <span className="tabular font-mono text-[12px] text-muted">{row.ms} ms</span>
          ) : null}
          {row.tone === "error" ? <CircleAlert aria-hidden className="size-3.5 text-bad" /> : null}
        </div>
        <p className={cn("text-[13px] leading-5", TONE_TEXT[row.tone])}>{row.message}</p>
        {row.target ? (
          <span className="mt-1 inline-block max-w-full truncate rounded-[6px] bg-surface-2 px-1.5 py-0.5 font-mono text-[12px] text-muted">
            {row.target}
          </span>
        ) : null}
        {row.detail ? <p className="mt-1 text-[12px] leading-5 text-muted">{row.detail}</p> : null}
        {row.files.length ? (
          <p className="mt-1 font-mono text-[12px] text-muted">{row.files.join(", ")}</p>
        ) : null}
        {row.code ? (
          <div className="mt-1.5">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen((o) => !o)}
              className="touch-target -mx-1 inline-flex h-6 items-center gap-1 rounded-[6px] px-1 text-[12px] font-medium text-muted hover:text-fg"
            >
              <ChevronRight
                aria-hidden
                className={cn("size-3.5 transition-transform duration-150", open ? "rotate-90" : null)}
              />
              {open ? "Hide the code" : "Show the code"}
              <span className="font-mono">{row.code.path}</span>
            </button>
            {open ? (
              <pre className="mt-1.5 overflow-x-auto rounded-[8px] border border-line bg-bg p-2.5 font-mono text-[12px] leading-5">
                <code>{row.code.snippet}</code>
                {row.code.extraLines ? (
                  <span className="mt-1 block text-muted">and {row.code.extraLines} more lines</span>
                ) : null}
              </pre>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
});
