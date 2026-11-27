"use client";
import type { AgentName } from "@autopilot/core";
import type { AgentStatusRow } from "@/lib/rows";
import type { DisplayState } from "./state-pill";
import { cn } from "./ui/cn";

// The 6 stages of the autopilot loop (spec section 4) and the agents that do each one.
export const STAGES: { id: string; label: string; agents: AgentName[] }[] = [
  { id: "connect", label: "Connect", agents: ["Conductor", "Strategist"] },
  { id: "look", label: "Look", agents: ["Scout", "Lens", "Oracle", "Rival", "Radar"] },
  { id: "diagnose", label: "Diagnose", agents: ["Doctor", "Ledger"] },
  {
    id: "fix",
    label: "Fix",
    agents: [
      "Gatekeeper",
      "Renderer",
      "Marker",
      "Cartographer",
      "Architect",
      "Scribe",
      "Polyglot",
      "Sprinter",
      "Lantern",
      "Herald",
    ],
  },
  { id: "publish", label: "Publish", agents: ["Judge", "Courier"] },
  { id: "watch", label: "Watch", agents: ["Sentinel"] },
];

const BUSY: DisplayState[] = ["queued", "thinking", "working"];

export function PipelineStrip({
  displayState,
}: {
  statuses: Record<string, AgentStatusRow>;
  displayState: (a: AgentName) => DisplayState;
}) {
  const counts = STAGES.map((s) => s.agents.filter((a) => BUSY.includes(displayState(a))).length);
  return (
    <nav
      aria-label="Autopilot loop"
      tabIndex={0}
      className="-mx-4 overflow-x-auto rounded-[8px] px-4 md:mx-0 md:px-0"
    >
      <ol className="flex min-w-[640px] items-center">
        {STAGES.map((stage, i) => {
          const busy = counts[i]! > 0;
          const nextBusy = i < STAGES.length - 1 && counts[i + 1]! > 0;
          return (
            <li key={stage.id} className="flex flex-1 items-center last:flex-none">
              <div
                data-busy={busy || undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2 rounded-full border px-3 text-[13px] transition-colors duration-200",
                  busy ? "border-accent/50 bg-accent/10 text-fg" : "border-line bg-surface text-muted",
                )}
              >
                <span className="tabular font-mono text-[12px] text-muted">{i + 1}</span>
                <span className="font-medium">{stage.label}</span>
                <span
                  aria-label={`${counts[i]} running`}
                  className={cn(
                    "tabular grid h-5 min-w-5 place-items-center rounded-full px-1 font-mono text-[12px]",
                    busy ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted",
                  )}
                >
                  {counts[i]}
                </span>
              </div>
              {i < STAGES.length - 1 ? (
                <div aria-hidden className="relative mx-2 h-px flex-1 overflow-hidden bg-line-strong">
                  {busy || nextBusy ? (
                    <>
                      <span className="particle absolute top-1/2 size-1 -translate-y-1/2 rounded-full bg-accent" />
                      <span className="particle absolute top-1/2 size-1 -translate-y-1/2 rounded-full bg-accent [animation-delay:0.5s]" />
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
