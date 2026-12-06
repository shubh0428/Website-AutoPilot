// Writes agent_events and moves agent_status cards (Realtime pushes both to the Agent Floor).
import type { AgentEventKind, AgentName, AgentState, Db } from "@autopilot/core";
import { cardMessage } from "@autopilot/core";

export interface EmitOptions {
  state?: AgentState;
  progress?: number | null; // 0 to 1
  task?: string;
  payload?: Record<string, unknown>;
  foundDelta?: number;
  fixedDelta?: number;
  lastChange?: { label: string; href?: string };
  blockedBy?: string;
  /**
   * Our own engineering, not an action on this client's site: work spanning every client, checks on our
   * suppliers, demo runs. Global jobs are attached to one client's site so they have somewhere to run,
   * which means without this flag our housekeeping appears on that client's dashboard. Flagged events
   * are kept out of the popups and the Live Console. Default is false: an ordinary event is their work.
   */
  internal?: boolean;
}

const THOUGHT_MIN_INTERVAL_MS = 5000;

/** What a graph needs to report progress: the Agent Floor (Emitter) or a free scan broadcast. */
export interface AgentReporter {
  emit(agent: AgentName, kind: AgentEventKind, message: string, opts?: EmitOptions): Promise<void>;
  status(
    agent: AgentName,
    state: AgentState,
    message: string,
    opts?: Omit<EmitOptions, "state">,
  ): Promise<void>;
  handoff(from: AgentName, to: AgentName, message: string): Promise<void>;
}

export class Emitter implements AgentReporter {
  private lastThought = new Map<string, number>();

  constructor(
    private readonly db: Db,
    readonly siteId: string,
    readonly runId: string | null,
  ) {}

  async emit(agent: AgentName, kind: AgentEventKind, message: string, opts: EmitOptions = {}): Promise<void> {
    // At most one thought summary every 5 seconds per agent (spec section 22).
    if (kind === "thought_summary" && opts.state === undefined) {
      const now = Date.now();
      const last = this.lastThought.get(agent) ?? 0;
      if (now - last < THOUGHT_MIN_INTERVAL_MS) return;
      this.lastThought.set(agent, now);
    }
    const { error } = await this.db.rpc("record_agent_event", {
      _site: this.siteId,
      _run: this.runId,
      _agent: agent,
      _kind: kind,
      _message: cardMessage(message),
      _payload: opts.internal ? { ...(opts.payload ?? {}), internal: true } : (opts.payload ?? {}),
      _state: opts.state ?? null,
      _progress: opts.progress ?? null,
      _task: opts.task ? cardMessage(opts.task) : null,
      _found_delta: opts.foundDelta ?? 0,
      _fixed_delta: opts.fixedDelta ?? 0,
      _last_change: opts.lastChange ?? null,
      _blocked_by: opts.blockedBy ?? null,
    });
    if (error) throw new Error(`record_agent_event failed: ${error.message}`);
  }

  status(agent: AgentName, state: AgentState, message: string, opts: Omit<EmitOptions, "state"> = {}) {
    return this.emit(agent, "status", message, { ...opts, state });
  }

  /** A short beam on the floor from one card to the next. */
  handoff(from: AgentName, to: AgentName, message: string) {
    return this.emit(from, "status", message, { payload: { handoff: { from, to } } });
  }

  /** Bind to one agent, matching AgentRuntimeContext.emit. */
  forAgent(agent: AgentName) {
    return (e: { kind: AgentEventKind; messagePlain: string; payload?: Record<string, unknown> }) =>
      this.emit(agent, e.kind, e.messagePlain, { payload: e.payload });
  }
}
