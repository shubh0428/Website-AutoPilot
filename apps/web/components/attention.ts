import type { DisplayState } from "./state-pill";

export interface AttentionAgent {
  state: DisplayState;
  blockedBy: string | null;
}

export interface AttentionGroup {
  state: string;
  label: string;
  dot: string;
  count: number;
}

/**
 * The counts shown next to "Live" at the top of the Agent floor. "Blocked" covers two different things,
 * and they need different words: an agent waiting for a key is something the owner can connect, while an
 * agent that found no automatic fix needs a developer. Counting them together sent owners looking for a
 * missing connection that was already there.
 */
export function attentionGroups(agents: AttentionAgent[]): AttentionGroup[] {
  const count = (p: (a: AttentionAgent) => boolean) => agents.filter(p).length;
  const developer = (a: AttentionAgent) => a.state === "blocked" && a.blockedBy === "coding_agent";
  return [
    {
      state: "waiting_approval",
      label: "waiting for you",
      dot: "bg-warn",
      count: count((a) => a.state === "waiting_approval"),
    },
    { state: "error", label: "with errors", dot: "bg-bad", count: count((a) => a.state === "error") },
    { state: "blocked", label: "need a developer", dot: "border border-muted", count: count(developer) },
    {
      state: "blocked",
      label: "blocked",
      dot: "border border-muted",
      count: count((a) => a.state === "blocked" && !developer(a)),
    },
  ].filter((a) => a.count > 0);
}
