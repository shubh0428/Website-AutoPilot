// What the narrator says. Pure, so the wording can be unit tested.
import type { AgentName, AgentState } from "@autopilot/core";
import { relativeTime, toMs } from "../../lib/format";
import { connectorLabel, type ConsoleRow } from "./model";

export interface NarratorStatus {
  agent: AgentName;
  state: AgentState;
  task: string | null;
  /** Key of the connector the agent is waiting for, from agent_status.blocked_by. */
  blockedBy?: string | null;
  /** When this card last moved, from agent_status.last_event_at: the newest one speaks. */
  at?: string | null;
}

export interface Narration {
  /** Whose glyph the avatar shows. Conductor runs the floor, so it speaks when no one else is working. */
  agent: AgentName;
  headline: string;
  secondary: string;
  busy: boolean;
}

/** An event older than this is history, not "right now". */
const FRESH_MS = 120_000;
const RECENT_ERROR_MS = 300_000;
const DEFAULT_AGENT: AgentName = "Conductor";

/** "Writing a new title" from Scribe becomes "Scribe is writing a new title." */
function sentence(agent: AgentName, task: string): string {
  const trimmed = task.trim().replace(/[.]+$/, "");
  if (!trimmed) return `${agent} is working on your site now.`;
  if (trimmed.toLowerCase().startsWith(agent.toLowerCase())) return `${trimmed}.`;
  const first = trimmed.split(/\s+/)[0] ?? "";
  if (/ing$/i.test(first)) return `${agent} is ${trimmed.charAt(0).toLowerCase()}${trimmed.slice(1)}.`;
  return `${agent}: ${trimmed}.`;
}

function names(list: AgentName[]): string {
  if (list.length === 1) return list[0]!;
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, 2).join(", ")} and ${list.length - 2} more`;
}

/** The card in this state that moved most recently: that is the step happening right now. */
function latest(statuses: NarratorStatus[], state: AgentState): NarratorStatus | undefined {
  let best: NarratorStatus | undefined;
  for (const s of statuses) {
    if (s.state !== state) continue;
    if (!best || toMs(s.at) >= toMs(best.at)) best = s;
  }
  return best;
}

export function narrate(input: {
  /** Newest first, the same order the console keeps them in. */
  rows: ConsoleRow[];
  statuses?: NarratorStatus[];
  now?: number;
}): Narration {
  const now = input.now ?? Date.now();
  const statuses = input.statuses ?? [];
  const rows = input.rows;
  const active = latest(statuses, "working") ?? latest(statuses, "thinking");
  const waiting = statuses.find((s) => s.state === "waiting_approval");
  const blocked = statuses.find((s) => s.state === "blocked");
  const queued = statuses.filter((s) => s.state === "queued").map((s) => s.agent);
  const newest = rows[0];
  const fresh = newest && now - toMs(newest.at) < FRESH_MS ? newest : undefined;
  const failure = rows.find((r) => r.tone === "error" && now - toMs(r.at) < RECENT_ERROR_MS);

  let agent = DEFAULT_AGENT;
  let headline = "All quiet. Nothing is running right now.";
  if (active) {
    agent = active.agent;
    const task = active.task ?? rows.find((r) => r.agent === active.agent)?.message ?? "";
    headline = sentence(active.agent, task);
  } else if (fresh) {
    agent = fresh.agent;
    headline = fresh.message;
  }

  let secondary: string;
  if (blocked) {
    // "coding_agent" does not mean a missing connection: no automatic fix covers the case, so the
    // honest sentence names a person, not a key the owner would then go hunting for.
    const label = connectorLabel(blocked.blockedBy) ?? blocked.blockedBy;
    secondary =
      blocked.blockedBy === "coding_agent"
        ? `${blocked.agent} cannot fix this one automatically, it needs a developer.`
        : label
          ? `${blocked.agent} is waiting for a connection to ${label}.`
          : `${blocked.agent} is waiting for a connection before it can start.`;
  } else if (waiting) {
    secondary = `${waiting.agent} has a change waiting for your approval.`;
  } else if (failure) {
    secondary = `Last problem: ${failure.message}`;
  } else if (queued.length) {
    secondary = `Next in line: ${names(queued)}.`;
  } else if (active || fresh) {
    secondary = "Every step shows up in the log below as it happens.";
  } else if (newest) {
    const ago = relativeTime(newest.at, now);
    secondary =
      ago === "now"
        ? "The last step finished a moment ago."
        : `The last step finished ${ago} ago. Nothing is waiting for you.`;
  } else {
    secondary = "Nothing has run for this site yet. The log fills up as soon as a job starts.";
  }

  return { agent, headline, secondary, busy: !!active };
}
