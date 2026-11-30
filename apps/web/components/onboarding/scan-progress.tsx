"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { AGENT_BY_NAME, LAYER_BY_ID, type AgentName, type AgentState } from "@autopilot/core";
import { AgentGlyph } from "@/components/agent-glyph";
import { LiveConsole } from "@/components/console/live-console";
import { mergeEvents } from "@/components/console/model";
import type { NarratorStatus } from "@/components/console/narrate";
import { StatePill, type DisplayState } from "@/components/state-pill";
import { cn } from "@/components/ui/cn";
import type { AgentEventRow } from "@/lib/rows";

export interface ScanAgent {
  agent: AgentName;
  state: AgentState;
  task: string | null;
  progress: number | null;
}

const TERMINAL: Record<string, true> = { succeeded: true, failed: true, cancelled: true };
const POLL_MS = 3000;
const FLUSH_MS = 250;
const MAX_EVENTS = 120;

/**
 * Compact Agent Floor for the scan step: Scout, Lens and Doctor live from agent_status over Realtime, plus
 * the live console on the same channel so the step keeps one subscription. The run status is polled
 * (agent_runs is not on Realtime); when it finishes the page reloads its scores.
 */
export function ScanProgress({
  siteId,
  runId,
  runStatus,
  agents: initial,
  initialEvents,
}: {
  siteId: string;
  runId: string | null;
  runStatus: string | null;
  agents: ScanAgent[];
  /** Last events for this site from the server, newest first. */
  initialEvents: AgentEventRow[];
}) {
  const router = useRouter();
  const [agents, setAgents] = useState(initial);
  const [events, setEvents] = useState(initialEvents);
  const [live, setLive] = useState<"connecting" | "live" | "offline">("connecting");
  const buffer = useRef<AgentEventRow[]>([]);
  const finished = runStatus !== null && TERMINAL[runStatus] === true;

  useEffect(() => {
    if (finished) return;
    let client: SupabaseClient | null = null;
    let channel: RealtimeChannel | null = null;
    let poll: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    void (async () => {
      // Loaded after first paint, like the Agent Floor: the realtime client is the largest script here.
      const { supabaseBrowser } = await import("@/lib/supabase/client");
      if (cancelled) return;
      const sb = (client = supabaseBrowser());
      // Realtime joins with the user's JWT so RLS lets this site's rows through.
      const { data: auth } = await sb.auth.getSession();
      if (auth.session) await sb.realtime.setAuth(auth.session.access_token);
      if (cancelled) return;
      channel = sb
        .channel(`onboarding-scan:${siteId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "agent_status", filter: `site_id=eq.${siteId}` },
          (p) => {
            const row = p.new;
            if (!row || !("agent" in row)) return;
            setAgents((list) =>
              list.map((a) =>
                a.agent === row.agent
                  ? {
                      ...a,
                      state: row.state as AgentState,
                      task: (row.current_task_plain as string | null) ?? null,
                      progress: (row.progress as number | null) ?? null,
                    }
                  : a,
              ),
            );
          },
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "agent_events", filter: `site_id=eq.${siteId}` },
          (p) => buffer.current.push(p.new as AgentEventRow),
        )
        .subscribe((s) => {
          setLive(
            s === "SUBSCRIBED" ? "live" : s === "CLOSED" || s === "CHANNEL_ERROR" ? "offline" : "connecting",
          );
          // The server starts streaming shortly after SUBSCRIBED: refetch so the gap is not lost.
          if (s !== "SUBSCRIBED") return;
          void (async () => {
            const { data } = await sb
              .from("agent_events")
              .select("*")
              .eq("site_id", siteId)
              .order("created_at", { ascending: false })
              .limit(MAX_EVENTS);
            if (data) buffer.current.push(...(data as AgentEventRow[]));
          })();
        });
      if (!runId) return;
      poll = setInterval(async () => {
        const { data } = await sb.from("agent_runs").select("status").eq("id", runId).maybeSingle();
        if (data && TERMINAL[String(data.status)]) {
          clearInterval(poll);
          router.refresh();
        }
      }, POLL_MS);
    })();
    const flush = setInterval(() => {
      if (!buffer.current.length) return;
      const batch = buffer.current;
      buffer.current = [];
      setEvents((prev) => mergeEvents(prev, batch, MAX_EVENTS));
    }, FLUSH_MS);
    return () => {
      cancelled = true;
      clearInterval(poll);
      clearInterval(flush);
      if (channel && client) void client.removeChannel(channel);
    };
  }, [finished, runId, siteId, router]);

  const narratorStatuses = useMemo<NarratorStatus[]>(
    () => agents.map((a) => ({ agent: a.agent, state: a.state, task: a.task })),
    [agents],
  );

  return (
    <section aria-labelledby="scan-agents-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="scan-agents-h" className="text-[16px] font-semibold">
          {finished ? "The scan is done" : "Agents reading your site"}
        </h2>
        {finished ? null : (
          <p className="flex items-center gap-2 text-[13px] text-muted">
            <span aria-hidden className="relative flex size-2">
              {live === "live" ? (
                <span className="live-ping absolute inset-0 rounded-full bg-accent" />
              ) : null}
              <span
                className={cn("relative size-2 rounded-full", live === "live" ? "bg-accent" : "bg-muted")}
              />
            </span>
            {live === "live" ? "Live" : live === "offline" ? "Reconnecting" : "Connecting"}
          </p>
        )}
      </div>
      <ul className="grid gap-3 md:grid-cols-3">
        {agents.map((a) => {
          const state: DisplayState = finished && runStatus === "succeeded" ? "done" : a.state;
          const working = state === "working";
          return (
            <li
              key={a.agent}
              data-agent={a.agent}
              data-state={state}
              className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
              style={{ borderTopColor: LAYER_BY_ID[AGENT_BY_NAME[a.agent].layer].color, borderTopWidth: 2 }}
            >
              <div className="flex items-center gap-3">
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-[8px] border border-line bg-surface-2",
                    working ? "text-accent" : "text-fg",
                  )}
                >
                  <AgentGlyph name={a.agent} />
                </span>
                <span className="min-w-0 flex-1 text-[14px] font-semibold">{a.agent}</span>
                <StatePill state={state} />
              </div>
              <p title={a.task ?? undefined} className="truncate text-[13px] text-muted">
                {a.task ?? AGENT_BY_NAME[a.agent].subtitle}
              </p>
              <div aria-hidden className="relative h-1 overflow-hidden rounded-full bg-surface-2">
                {working && a.progress != null ? (
                  <span
                    className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-200 ease-[var(--ease-out)]"
                    style={{ width: `${Math.round(Math.min(1, Math.max(0, a.progress)) * 100)}%` }}
                  />
                ) : working ? (
                  <span className="shimmer absolute inset-y-0 w-1/3 rounded-full bg-accent/70" />
                ) : state === "done" ? (
                  <span className="absolute inset-0 rounded-full bg-accent/50" />
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <LiveConsole
        siteId={siteId}
        initialEvents={initialEvents}
        events={finished ? undefined : events}
        live={finished ? undefined : live}
        statuses={finished ? undefined : narratorStatuses}
        title="What the agents are doing"
        logClassName="max-h-[320px]"
      />
    </section>
  );
}
