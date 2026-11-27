"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { AGENT_BY_NAME, LAYER_BY_ID, type AgentName, type AgentState } from "@autopilot/core";
import { AgentGlyph } from "@/components/agent-glyph";
import { StatePill, type DisplayState } from "@/components/state-pill";
import { cn } from "@/components/ui/cn";

export interface ScanAgent {
  agent: AgentName;
  state: AgentState;
  task: string | null;
  progress: number | null;
}

const TERMINAL: Record<string, true> = { succeeded: true, failed: true, cancelled: true };
const POLL_MS = 3000;

/**
 * Compact Agent Floor for the scan step: Scout, Lens and Doctor live from agent_status over Realtime. The run
 * status is polled (agent_runs is not on Realtime); when it finishes the page reloads its scores.
 */
export function ScanProgress({
  siteId,
  runId,
  runStatus,
  agents: initial,
}: {
  siteId: string;
  runId: string | null;
  runStatus: string | null;
  agents: ScanAgent[];
}) {
  const router = useRouter();
  const [agents, setAgents] = useState(initial);
  const [live, setLive] = useState<"connecting" | "live" | "offline">("connecting");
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
        .subscribe((s) =>
          setLive(
            s === "SUBSCRIBED" ? "live" : s === "CLOSED" || s === "CHANNEL_ERROR" ? "offline" : "connecting",
          ),
        );
      if (!runId) return;
      poll = setInterval(async () => {
        const { data } = await sb.from("agent_runs").select("status").eq("id", runId).maybeSingle();
        if (data && TERMINAL[String(data.status)]) {
          clearInterval(poll);
          router.refresh();
        }
      }, POLL_MS);
    })();
    return () => {
      cancelled = true;
      clearInterval(poll);
      if (channel && client) void client.removeChannel(channel);
    };
  }, [finished, runId, siteId, router]);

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
      <p aria-live="polite" className="sr-only">
        {agents.map((a) => `${a.agent}: ${a.task ?? a.state}`).join(". ")}
      </p>
    </section>
  );
}
