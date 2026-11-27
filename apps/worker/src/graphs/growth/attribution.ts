// C07 lead attribution for the weekly report: leads (landing page, channel, source only; inserted by the CRM
// webhook) joined with GA4 sessions per page and channel over the same period.
import type { Db } from "@autopilot/core";
import {
  attributeLeads,
  type Attribution,
  type LeadRow,
  type SessionRow,
} from "@autopilot/agents/grow/index";
import { allRows } from "./rows";

export async function leadAttributionFor(
  db: Db,
  siteId: string,
  since: Date,
  until: Date = new Date(),
): Promise<Attribution> {
  const [leads, sessions] = await Promise.all([
    allRows<LeadRow>((a, b) =>
      db
        .from("lead_attribution")
        .select("landing_page, channel, source")
        .eq("site_id", siteId)
        .gte("received_at", since.toISOString())
        .lt("received_at", until.toISOString())
        .order("id")
        .range(a, b),
    ),
    allRows<SessionRow>((a, b) =>
      db
        .from("ga4_daily")
        .select("page, channel, sessions")
        .eq("site_id", siteId)
        .gte("date", since.toISOString().slice(0, 10))
        .lt("date", until.toISOString().slice(0, 10))
        .order("id")
        .range(a, b),
    ),
  ]);
  return attributeLeads(leads, sessions);
}
