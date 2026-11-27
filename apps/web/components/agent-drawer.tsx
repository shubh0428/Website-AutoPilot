"use client";
import { AGENT_BY_NAME, LAYER_BY_ID, type AgentName } from "@autopilot/core";
import type { AgentEventRow, AgentStatusRow } from "@/lib/rows";
import { clockTime } from "@/lib/format";
import { AgentGlyph } from "./agent-glyph";
import { StatePill, type DisplayState } from "./state-pill";
import { Drawer } from "./ui/drawer";

const KIND_LABEL: Record<string, string> = {
  status: "Status",
  thought_summary: "Working on",
  tool_call: "Tool call",
  finding: "Finding",
  change_proposed: "Change proposed",
  waiting_approval: "Waiting for approval",
  published: "Published",
  rolled_back: "Rolled back",
  error: "Error",
  metric: "Metric",
};

export function AgentDrawer({
  agent,
  status,
  displayState,
  events,
  isAdmin,
  onClose,
}: {
  agent: AgentName | null;
  siteId: string;
  status: AgentStatusRow | undefined;
  displayState: DisplayState;
  events: AgentEventRow[];
  isAdmin: boolean;
  onClose: () => void;
}) {
  if (!agent) return null;
  const meta = AGENT_BY_NAME[agent];
  const layer = LAYER_BY_ID[meta.layer];
  const specific = meta.owns.length < 32;
  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <AgentGlyph name={agent} />
          {agent}
        </span>
      }
      description={`${meta.subtitle}. ${layer.label} layer.`}
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <StatePill state={displayState} />
          <p className="min-w-0 flex-1 truncate text-[13px]">
            {status?.current_task_plain ?? "Waiting for the next job"}
          </p>
        </div>
        <p className="text-[14px] leading-6">{meta.job}</p>
        <dl className="grid grid-cols-2 gap-3 text-[13px]">
          <div className="rounded-[8px] border border-line p-3">
            <dt className="text-muted">Problems owned</dt>
            <dd className="mt-1 font-mono">{specific ? meta.owns.join(", ") : "All 32 rules"}</dd>
          </div>
          <div className="rounded-[8px] border border-line p-3">
            <dt className="text-muted">Tools</dt>
            <dd className="mt-1">{meta.tools}</dd>
          </div>
        </dl>
        <section aria-labelledby="timeline-h">
          <h3 id="timeline-h" className="mb-2 text-[14px] font-semibold">
            Timeline
          </h3>
          {events.length === 0 ? (
            <p className="text-[13px] text-muted">No events yet for {agent} on this site.</p>
          ) : (
            <ol className="relative flex flex-col gap-3 border-l border-line pl-4">
              {events.map((e) => (
                <li key={e.id} className="text-[13px]">
                  <span
                    aria-hidden
                    className={`absolute -left-[3px] mt-1.5 size-1.5 rounded-full ${e.kind === "error" ? "bg-bad" : e.kind === "finding" ? "bg-warn" : "bg-muted"}`}
                  />
                  <div className="flex items-baseline gap-2">
                    <span className="text-muted">{KIND_LABEL[e.kind] ?? e.kind}</span>
                    <time className="tabular font-mono text-[12px] text-muted">
                      {clockTime(e.created_at)}
                    </time>
                  </div>
                  <p className="leading-5">{e.message_plain}</p>
                  {isAdmin && e.kind === "tool_call" && Object.keys(e.payload ?? {}).length > 0 ? (
                    <pre className="mt-1 overflow-x-auto rounded-[8px] bg-surface-2 p-2 font-mono text-[12px] text-muted">
                      {JSON.stringify(e.payload, null, 2).slice(0, 1200)}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Drawer>
  );
}
