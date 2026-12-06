"use client";
import { useEffect, useRef } from "react";
import { useAgentEvents } from "../console/use-agent-events";
import { useToast } from "../toast";
import { clientAlerts, type ClientAlert } from "./client-alerts";
import type { AgentEventRow } from "@/lib/rows";

/**
 * Pops up the few moments worth interrupting someone for: a problem found on their site, a change
 * waiting for them, a change that went live, a change that was undone. It reuses the Live Console's
 * one Realtime subscription and the toast strip the rest of the app already uses, so nothing new is
 * added to the page except the decision about what deserves a popup.
 *
 * Nothing is shown for events that happened before the page was opened. A client who arrives in the
 * morning should not be met by a stack of popups about last night; the bell holds that history.
 */
export function LiveAlerts({
  siteId,
  basePath,
  onAlerts,
}: {
  siteId: string;
  basePath: string;
  onAlerts?: (alerts: ClientAlert[]) => void;
}) {
  const { events } = useAgentEvents({ siteId, initial: [], max: 40 });
  const toast = useToast();
  const shown = useRef<Set<string>>(new Set());
  const opened = useRef(Date.now());
  const first = useRef(true);

  useEffect(() => {
    // The first batch is whatever was already in the log when the page loaded: remember it, show none.
    const alerts = clientAlerts(events as AgentEventRow[], basePath);
    if (first.current) {
      first.current = false;
      for (const a of alerts) shown.current.add(a.id);
      onAlerts?.(alerts);
      return;
    }
    const fresh = alerts.filter(
      (a) => !shown.current.has(a.id) && new Date(a.createdAt).getTime() >= opened.current,
    );
    if (!fresh.length) return;
    for (const a of fresh) {
      shown.current.add(a.id);
      toast.show({ message: a.message, tone: a.tone });
    }
    onAlerts?.(alerts);
  }, [events, basePath, toast, onAlerts]);

  return null;
}
