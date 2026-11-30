"use client";
import dynamic from "next/dynamic";
import type { AgentName } from "@autopilot/core";
import type { AgentEventRow } from "@/lib/rows";
import { LiveConsole } from "./console/live-console";
import type { NarratorStatus } from "./console/narrate";
import type { ConnectionState } from "./console/use-agent-events";

// Only narrow screens open the console as a drawer, on demand: its dialog code stays off first load.
const Drawer = dynamic(() => import("./ui/drawer").then((m) => m.Drawer), { ssr: false });

/**
 * The Agent Floor side panel: the live console, fed by the floor's own Realtime subscription so the
 * page keeps one channel. Below xl it opens as a drawer instead.
 */
export function ActivityStream({
  siteId,
  events,
  live,
  statuses,
  open,
  onClose,
  onSelectAgent,
}: {
  siteId: string;
  events: AgentEventRow[];
  live: ConnectionState;
  statuses: NarratorStatus[];
  open: boolean;
  onClose: () => void;
  onSelectAgent: (a: AgentName) => void;
}) {
  return (
    <>
      <aside
        aria-label="Live console"
        className="sticky top-28 hidden max-h-[calc(100dvh-8rem)] w-[380px] shrink-0 flex-col xl:flex 2xl:w-[420px]"
      >
        <LiveConsole
          siteId={siteId}
          initialEvents={events}
          events={events}
          live={live}
          statuses={statuses}
          logClassName="max-h-[calc(100dvh-25rem)] min-h-[160px]"
          onSelectAgent={onSelectAgent}
        />
      </aside>
      {open ? (
        <Drawer open onClose={onClose} title="Live console" description="Every step as it happens">
          <LiveConsole
            siteId={siteId}
            initialEvents={events}
            events={events}
            live={live}
            statuses={statuses}
            title="What is happening now"
            logClassName="max-h-[55dvh] min-h-[160px]"
            onSelectAgent={(a) => {
              onClose();
              onSelectAgent(a);
            }}
          />
        </Drawer>
      ) : null}
    </>
  );
}
