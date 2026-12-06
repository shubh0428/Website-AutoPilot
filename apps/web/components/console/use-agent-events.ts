"use client";
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { AgentEventRow } from "@/lib/rows";
import { isClientVisible, mergeEvents } from "./model";

export type ConnectionState = "connecting" | "live" | "offline";

const FLUSH_MS = 250;
const RESYNC_MS = 2000;
const INITIAL_ROWS = 60;

/**
 * One Realtime subscription on agent_events for a site, batched every 250 ms. Same pattern as the Agent
 * Floor: join with the user's JWT or RLS hides every row, then refetch once the channel is live so
 * nothing written during the handshake is lost. Pages that already subscribe pass their own list to the
 * console instead and leave this off.
 */
export function useAgentEvents({
  siteId,
  initial,
  max,
  enabled = true,
}: {
  siteId: string;
  initial: AgentEventRow[];
  max: number;
  enabled?: boolean;
}): { events: AgentEventRow[]; live: ConnectionState } {
  // The rows rendered on the server go through the same filter as the live ones.
  const [events, setEvents] = useState<AgentEventRow[]>(() => initial.filter(isClientVisible));
  const [live, setLive] = useState<ConnectionState>("connecting");
  const buffer = useRef<AgentEventRow[]>([]);

  useEffect(() => {
    if (!enabled) return;
    let client: SupabaseClient | null = null;
    let channel: RealtimeChannel | null = null;
    let resyncTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    void (async () => {
      // Loaded after first paint: the realtime client is the largest script on the page.
      const { supabaseBrowser } = await import("@/lib/supabase/client");
      if (cancelled) return;
      const sb = (client = supabaseBrowser());
      const { data: auth } = await sb.auth.getSession();
      if (auth.session) await sb.realtime.setAuth(auth.session.access_token);
      if (cancelled) return;
      channel = sb
        .channel(`console:${siteId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "agent_events", filter: `site_id=eq.${siteId}` },
          (p) => buffer.current.push(p.new as AgentEventRow),
        )
        .subscribe((s) => {
          setLive(
            s === "SUBSCRIBED" ? "live" : s === "CLOSED" || s === "CHANNEL_ERROR" ? "offline" : "connecting",
          );
          if (s !== "SUBSCRIBED") return;
          const resync = async () => {
            const { data } = await sb
              .from("agent_events")
              .select("*")
              .eq("site_id", siteId)
              .order("created_at", { ascending: false })
              .limit(INITIAL_ROWS);
            if (data) buffer.current.push(...(data as AgentEventRow[]));
          };
          void resync();
          resyncTimer = setTimeout(() => void resync(), RESYNC_MS);
        });
    })();

    const timer = setInterval(() => {
      if (!buffer.current.length) return;
      const batch = buffer.current;
      buffer.current = [];
      setEvents((prev) => mergeEvents(prev, batch, max));
    }, FLUSH_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      clearTimeout(resyncTimer);
      if (channel && client) void client.removeChannel(channel);
    };
  }, [siteId, max, enabled]);

  return { events, live };
}
