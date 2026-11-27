import type { AgentState } from "@autopilot/core";
import { Check } from "lucide-react";
import { cn } from "./ui/cn";

export type DisplayState = AgentState | "done";

const LABEL: Record<DisplayState, string> = {
  idle: "Idle",
  queued: "Queued",
  thinking: "Thinking",
  working: "Working",
  waiting_approval: "Waiting approval",
  blocked: "Blocked",
  error: "Error",
  done: "Done",
};

export function StatePill({ state, className }: { state: DisplayState; className?: string }) {
  return (
    <span
      data-state={state}
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium",
        state === "idle" && "border-line text-muted",
        state === "queued" && "border-line-strong text-fg",
        (state === "thinking" || state === "working") && "border-accent/40 text-fg",
        state === "waiting_approval" && "border-warn/60 text-warn",
        state === "blocked" && "border-line-strong text-muted",
        state === "error" && "border-bad/60 text-bad",
        state === "done" && "border-accent/50 text-accent",
        className,
      )}
    >
      <StateMark state={state} />
      {LABEL[state]}
    </span>
  );
}

function StateMark({ state }: { state: DisplayState }) {
  switch (state) {
    case "idle":
      return <span aria-hidden className="size-1.5 rounded-full bg-muted/70" />;
    case "queued":
      return <span aria-hidden className="size-2 rounded-full border border-fg/70" />;
    case "thinking":
      return (
        <span aria-hidden className="flex gap-0.5">
          <span className="thinking-dot size-1 rounded-full bg-accent" />
          <span className="thinking-dot size-1 rounded-full bg-accent" />
          <span className="thinking-dot size-1 rounded-full bg-accent" />
        </span>
      );
    case "working":
      return (
        <span aria-hidden className="relative h-1 w-3 overflow-hidden rounded-full bg-accent/25">
          <span className="shimmer absolute inset-y-0 w-1.5 rounded-full bg-accent" />
        </span>
      );
    case "waiting_approval":
      return <span aria-hidden className="size-2 rounded-full border-2 border-warn" />;
    case "blocked":
      return <span aria-hidden className="h-0.5 w-2 rounded-full bg-muted" />;
    case "error":
      return <span aria-hidden className="size-1.5 rounded-full bg-bad" />;
    case "done":
      return <Check aria-hidden className="size-3" strokeWidth={2.5} />;
  }
}
