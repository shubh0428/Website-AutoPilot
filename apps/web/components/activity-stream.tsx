"use client";
import dynamic from "next/dynamic";
import type { AgentName } from "@autopilot/core";
import type { AgentEventRow } from "@/lib/rows";
import { clockTime } from "@/lib/format";
import { AgentGlyph } from "./agent-glyph";

// Only narrow screens open the stream as a drawer, on demand: its dialog code stays off first load.
const Drawer = dynamic(() => import("./ui/drawer").then((m) => m.Drawer), { ssr: false });

/** The side panel shows the newest rows; older ones stay in each agent's drawer timeline. */
const STREAM_ROWS = 40;

function StreamList({
  events,
  onSelectAgent,
}: {
  events: AgentEventRow[];
  onSelectAgent: (a: AgentName) => void;
}) {
  if (!events.length) {
    return (
      <p className="text-[13px] text-muted">
        Nothing yet. When an agent starts work, each step shows up here as a plain sentence.
      </p>
    );
  }
  return (
    <ol className="flex flex-col">
      {events.map((e) => (
        <li key={e.id} className="flex gap-3 border-b border-line py-2.5 last:border-0">
          <AgentGlyph name={e.agent} size={16} className="mt-1 shrink-0 text-muted" />
          <div className="min-w-0 flex-1 text-[13px] leading-5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onSelectAgent(e.agent)}
                className="touch-target -mx-1 inline-flex h-6 items-center rounded-[6px] px-1 font-medium hover:text-accent"
              >
                {e.agent}
              </button>
              <time
                suppressHydrationWarning
                dateTime={e.created_at}
                className="tabular shrink-0 font-mono text-[12px] text-muted"
              >
                {clockTime(e.created_at)}
              </time>
            </div>
            <p className={e.kind === "error" ? "text-bad" : "text-fg"}>{e.message_plain}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function ActivityStream({
  events,
  open,
  onClose,
  onSelectAgent,
}: {
  events: AgentEventRow[];
  open: boolean;
  onClose: () => void;
  onSelectAgent: (a: AgentName) => void;
}) {
  return (
    <>
      <aside
        aria-label="Activity stream"
        className="sticky top-28 hidden max-h-[calc(100dvh-8rem)] w-[340px] shrink-0 flex-col rounded-[10px] border border-line bg-surface xl:flex"
      >
        <h2 className="border-b border-line px-4 py-3 text-[14px] font-semibold">Activity</h2>
        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          <StreamList events={events.slice(0, STREAM_ROWS)} onSelectAgent={onSelectAgent} />
        </div>
      </aside>
      {open ? (
        <Drawer open onClose={onClose} title="Activity" description="Newest first, in plain words">
          <StreamList
            events={events.slice(0, STREAM_ROWS)}
            onSelectAgent={(a) => {
              onClose();
              onSelectAgent(a);
            }}
          />
        </Drawer>
      ) : null}
    </>
  );
}
