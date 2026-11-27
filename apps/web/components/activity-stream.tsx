"use client";
import type { AgentName } from "@autopilot/core";
import type { AgentEventRow } from "@/lib/rows";
import { clockTime } from "@/lib/format";
import { AgentGlyph } from "./agent-glyph";
import { Drawer } from "./ui/drawer";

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
          <AgentGlyph name={e.agent} size={16} className="mt-0.5 shrink-0 text-muted" />
          <div className="min-w-0 flex-1 text-[13px] leading-5">
            <button
              type="button"
              onClick={() => onSelectAgent(e.agent)}
              className="font-medium hover:text-accent"
            >
              {e.agent}
            </button>
            <span className="text-muted">: </span>
            <span className={e.kind === "error" ? "text-bad" : "text-fg"}>{e.message_plain}</span>
          </div>
          <time dateTime={e.created_at} className="tabular shrink-0 font-mono text-[12px] text-muted">
            {clockTime(e.created_at)}
          </time>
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
        className="sticky top-20 hidden max-h-[calc(100vh-6rem)] w-[340px] shrink-0 flex-col rounded-[10px] border border-line bg-surface xl:flex"
      >
        <h2 className="border-b border-line px-4 py-3 text-[14px] font-semibold">Activity</h2>
        <div className="min-h-0 flex-1 overflow-y-auto px-4">
          <StreamList events={events} onSelectAgent={onSelectAgent} />
        </div>
      </aside>
      <Drawer open={open} onClose={onClose} title="Activity" description="Newest first, in plain words">
        <StreamList
          events={events}
          onSelectAgent={(a) => {
            onClose();
            onSelectAgent(a);
          }}
        />
      </Drawer>
    </>
  );
}
