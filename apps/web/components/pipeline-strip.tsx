"use client";
import type { AgentName } from "@autopilot/core";
import { NumberTicker } from "./number-ticker";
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

const DOT: Partial<Record<DisplayState, string>> = {
  queued: "border border-accent",
  thinking: "bg-accent",
  working: "bg-accent",
  done: "bg-accent",
  waiting_approval: "bg-warn",
  blocked: "border border-muted",
  error: "bg-bad",
};

/**
 * Connected nodes for the 6 stages. Each node counts the agents running in it and shows one dot per agent;
 * particles travel along an edge while either end is busy. Scrolls sideways on narrow screens.
 */
export function PipelineStrip({ displayState }: { displayState: (a: AgentName) => DisplayState }) {
  const counts = STAGES.map((s) => s.agents.filter((a) => BUSY.includes(displayState(a))).length);
  const total = counts.reduce((a, b) => a + b, 0);
  return (
    <div
      role="region"
      aria-label={`Autopilot loop, ${total} ${total === 1 ? "agent" : "agents"} running`}
      tabIndex={0}
      className="relative -mx-4 overflow-x-auto px-4 py-1 [scrollbar-width:thin] md:mx-0 md:px-0"
    >
      <ol className="flex min-w-[720px] items-center">
        {STAGES.map((stage, i) => {
          const busy = counts[i]! > 0;
          const flowing = busy || (i < STAGES.length - 1 && counts[i + 1]! > 0);
          return (
            <li key={stage.id} className="flex flex-1 items-center last:flex-none">
              <div
                data-busy={busy || undefined}
                className={cn(
                  "flex shrink-0 flex-col gap-1.5 rounded-[10px] border px-3 py-2 transition-colors duration-200",
                  busy ? "border-accent/50 bg-accent/5" : "border-line bg-surface",
                )}
              >
                <div className="flex items-center gap-2 text-[13px]">
                  <span className="tabular font-mono text-[12px] text-muted">{i + 1}</span>
                  <span className={cn("font-medium", busy ? "text-fg" : "text-muted")}>{stage.label}</span>
                  <span
                    className={cn(
                      "grid h-5 min-w-5 place-items-center rounded-full px-1 font-mono text-[12px]",
                      busy ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted",
                    )}
                  >
                    <NumberTicker value={counts[i]!} />
                    <span className="sr-only"> running</span>
                  </span>
                </div>
                <ul className="flex h-2 items-center gap-1.5" aria-label={`${stage.label} agents`}>
                  {stage.agents.map((a) => {
                    const s = displayState(a);
                    return (
                      <li
                        key={a}
                        title={`${a}: ${s.replace("_", " ")}`}
                        className={cn(
                          "size-1.5 rounded-full transition-colors duration-200",
                          DOT[s] ?? "bg-muted/40",
                        )}
                      >
                        <span className="sr-only">
                          {a}, {s.replace("_", " ")}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
              {i < STAGES.length - 1 ? (
                <div aria-hidden className="relative mx-2 h-px min-w-6 flex-1 bg-line-strong">
                  {flowing ? (
                    <>
                      <span className="particle absolute top-1/2 size-1 -translate-y-1/2 rounded-full bg-accent" />
                      <span className="particle absolute top-1/2 size-1 -translate-y-1/2 rounded-full bg-accent [animation-delay:0.33s]" />
                      <span className="particle absolute top-1/2 size-1 -translate-y-1/2 rounded-full bg-accent [animation-delay:0.66s]" />
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
