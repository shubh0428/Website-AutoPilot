// Free scan progress over Supabase Realtime Broadcast (DECISIONS D11). Anonymous visitors subscribe to
// scan:<id>; there is no table access. Sent over REST with httpSend, so the worker never joins the channel.
import type { AgentEventKind, AgentName, AgentState, Db, ScanBroadcast } from "@autopilot/core";
import { cardMessage, scanChannel } from "@autopilot/core";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { AgentReporter, EmitOptions } from "./emitter";
import { log } from "./log";

const SCAN_AGENTS: Partial<Record<AgentName, true>> = { Scout: true, Lens: true, Oracle: true, Doctor: true };
const THOUGHT_MIN_INTERVAL_MS = 1000;

const STATE_MAP: Record<AgentState, ScanBroadcast["state"]> = {
  idle: "done",
  queued: "queued",
  thinking: "working",
  working: "working",
  waiting_approval: "working",
  blocked: "blocked",
  error: "error",
};

export class BroadcastReporter implements AgentReporter {
  private readonly channel: RealtimeChannel;
  private lastThought = new Map<AgentName, number>();

  constructor(
    private readonly db: Db,
    readonly scanId: string,
  ) {
    this.channel = db.channel(scanChannel(scanId));
  }

  private async send(event: "agent" | "done", payload: Record<string, unknown>): Promise<void> {
    try {
      await this.channel.httpSend(event, payload);
    } catch (e) {
      // Progress is best effort: the result is stored in free_scans either way.
      log.warn("broadcast failed", { event, error: (e as Error).message });
    }
  }

  async emit(agent: AgentName, kind: AgentEventKind, message: string, opts: EmitOptions = {}): Promise<void> {
    if (!SCAN_AGENTS[agent]) return;
    if (kind === "thought_summary" && opts.state === undefined) {
      const now = Date.now();
      if (now - (this.lastThought.get(agent) ?? 0) < THOUGHT_MIN_INTERVAL_MS) return;
      this.lastThought.set(agent, now);
    }
    const payload: ScanBroadcast = {
      agent: agent as ScanBroadcast["agent"],
      state: kind === "error" ? "error" : STATE_MAP[opts.state ?? "working"],
      messagePlain: cardMessage(message),
      at: new Date().toISOString(),
    };
    if (typeof opts.progress === "number") payload.progress = opts.progress;
    await this.send("agent", { ...payload });
  }

  status(agent: AgentName, state: AgentState, message: string, opts: Omit<EmitOptions, "state"> = {}) {
    return this.emit(agent, "status", message, { ...opts, state });
  }

  /** The next card is queued with the hand over message. */
  handoff(_from: AgentName, to: AgentName, message: string) {
    return this.emit(to, "status", message, { state: "queued" });
  }

  async done(status: "succeeded" | "failed"): Promise<void> {
    await this.send("done", { status });
    await this.db.removeChannel(this.channel).catch(() => undefined);
  }
}
