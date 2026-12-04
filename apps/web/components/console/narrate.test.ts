import { describe, expect, it } from "vitest";
import type { AgentEventRow } from "../../lib/rows";
import { toConsoleRow } from "./model";
import { narrate } from "./narrate";

const NOW = Date.parse("2026-11-30T10:00:00Z");
const iso = (secondsAgo: number) => new Date(NOW - secondsAgo * 1000).toISOString();

function row(over: Partial<AgentEventRow> = {}) {
  return toConsoleRow({
    id: over.id ?? "e1",
    created_at: over.created_at ?? iso(5),
    site_id: "s1",
    run_id: null,
    agent: over.agent ?? "Scout",
    kind: over.kind ?? "tool_call",
    message_plain: over.message_plain ?? "Scout read the home page",
    payload: over.payload ?? {},
  });
}

describe("narrate", () => {
  it("says who is working and what they are doing", () => {
    const n = narrate({
      rows: [row()],
      statuses: [{ agent: "Scribe", state: "working", task: "Writing a new title for the home page" }],
      now: NOW,
    });
    expect(n.agent).toBe("Scribe");
    expect(n.headline).toBe("Scribe is writing a new title for the home page.");
    expect(n.busy).toBe(true);
  });

  it("speaks for the agent that moved most recently when several are working", () => {
    const n = narrate({
      rows: [],
      statuses: [
        { agent: "Conductor", state: "working", task: "Planning this run", at: iso(300) },
        { agent: "Scribe", state: "working", task: "Writing a new title", at: iso(4) },
      ],
      now: NOW,
    });
    expect(n.agent).toBe("Scribe");
    expect(n.headline).toBe("Scribe is writing a new title.");
  });

  it("keeps a task that already names the agent", () => {
    const n = narrate({
      rows: [],
      statuses: [{ agent: "Doctor", state: "working", task: "Doctor is ranking 14 problems" }],
      now: NOW,
    });
    expect(n.headline).toBe("Doctor is ranking 14 problems.");
  });

  it("falls back to the agent's newest step when the card has no task", () => {
    const n = narrate({
      rows: [row({ agent: "Scout", message_plain: "Scout read 12 pages so far" })],
      statuses: [{ agent: "Scout", state: "working", task: null }],
      now: NOW,
    });
    expect(n.headline).toBe("Scout read 12 pages so far.");
  });

  it("uses the newest step when no card says it is working", () => {
    const n = narrate({ rows: [row({ message_plain: "Scout read the home page" })], now: NOW });
    expect(n.headline).toBe("Scout read the home page");
    expect(n.busy).toBe(false);
  });

  it("stays honest when nothing is running", () => {
    const n = narrate({ rows: [row({ created_at: iso(3600) })], now: NOW });
    expect(n.agent).toBe("Conductor");
    expect(n.headline).toBe("All quiet. Nothing is running right now.");
    expect(n.secondary).toBe("The last step finished 1h ago. Nothing is waiting for you.");
  });

  it("explains an empty site", () => {
    const n = narrate({ rows: [], now: NOW });
    expect(n.headline).toBe("All quiet. Nothing is running right now.");
    expect(n.secondary).toBe("Nothing has run for this site yet. The log fills up as soon as a job starts.");
  });

  it("puts a missing connection first", () => {
    const n = narrate({
      rows: [row()],
      statuses: [
        { agent: "Scribe", state: "working", task: "Writing a title" },
        { agent: "Radar", state: "blocked", task: null, blockedBy: "gsc" },
      ],
      now: NOW,
    });
    expect(n.secondary).toBe("Radar is waiting for a connection to Search Console.");
  });

  it("says a developer is needed, not a missing key, when no automatic fix covers the case", () => {
    const n = narrate({
      rows: [row()],
      statuses: [{ agent: "Gatekeeper", state: "blocked", task: null, blockedBy: "coding_agent" }],
      now: NOW,
    });
    expect(n.secondary).toBe("Gatekeeper cannot fix this one automatically, it needs a developer.");
    expect(n.secondary).not.toMatch(/Claude|connection/);
  });

  it("then a change waiting for the owner", () => {
    const n = narrate({
      rows: [],
      statuses: [{ agent: "Judge", state: "waiting_approval", task: null }],
      now: NOW,
    });
    expect(n.secondary).toBe("Judge has a change waiting for your approval.");
  });

  it("then the last problem", () => {
    const n = narrate({
      rows: [row({ kind: "error", message_plain: "Courier could not open a pull request" })],
      now: NOW,
    });
    expect(n.secondary).toBe("Last problem: Courier could not open a pull request");
  });

  it("then who is next in line", () => {
    const n = narrate({
      rows: [row()],
      statuses: [
        { agent: "Scout", state: "working", task: "Reading your pages" },
        { agent: "Doctor", state: "queued", task: null },
        { agent: "Scribe", state: "queued", task: null },
      ],
      now: NOW,
    });
    expect(n.secondary).toBe("Next in line: Doctor and Scribe.");
  });
});
