// C07 lead attribution (spec section 14): leads from the CRM webhook hold only landing page, channel and
// source (never a name, email or phone). This joins them with GA4 sessions into per page and per channel
// tables for the weekly report.
import { pagePath } from "./learning";

export interface LeadRow {
  landing_page: string | null;
  channel: string | null;
  source: string | null;
}

export interface SessionRow {
  page: string;
  channel: string;
  sessions: number;
}

export interface AttributionRow {
  page: string;
  channel: string;
  leads: number;
  sessions: number;
  /** Leads per 100 sessions, null without GA4 sessions for that row. */
  leadsPer100Sessions: number | null;
}

export interface Attribution {
  rows: AttributionRow[]; // page x channel
  byPage: AttributionRow[]; // channel "all"
  byChannel: AttributionRow[]; // page "all"
  totalLeads: number;
}

const UNKNOWN = "unknown";
const channelName = (c: string | null | undefined) =>
  (c ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_") || UNKNOWN;

function finish(
  m: Map<string, { page: string; channel: string; leads: number; sessions: number }>,
): AttributionRow[] {
  return [...m.values()]
    .map((r) => ({
      ...r,
      leadsPer100Sessions: r.sessions > 0 ? Math.round((r.leads / r.sessions) * 10_000) / 100 : null,
    }))
    .sort(
      (a, b) =>
        b.leads - a.leads ||
        b.sessions - a.sessions ||
        a.page.localeCompare(b.page) ||
        a.channel.localeCompare(b.channel),
    );
}

export function attributeLeads(leads: LeadRow[], sessions: SessionRow[]): Attribution {
  const cells = new Map<string, { page: string; channel: string; leads: number; sessions: number }>();
  const pages = new Map<string, { page: string; channel: string; leads: number; sessions: number }>();
  const channels = new Map<string, { page: string; channel: string; leads: number; sessions: number }>();
  const bump = (page: string, channel: string, l: number, s: number) => {
    for (const [m, p, c] of [
      [cells, page, channel],
      [pages, page, "all"],
      [channels, "all", channel],
    ] as const) {
      const id = `${p}\u0000${c}`;
      const r = m.get(id) ?? { page: p, channel: c, leads: 0, sessions: 0 };
      r.leads += l;
      r.sessions += s;
      m.set(id, r);
    }
  };
  for (const l of leads)
    bump(l.landing_page ? pagePath(l.landing_page) : UNKNOWN, channelName(l.channel), 1, 0);
  for (const s of sessions) bump(s.page ? pagePath(s.page) : UNKNOWN, channelName(s.channel), 0, s.sessions);
  return {
    rows: finish(cells).filter((r) => r.leads > 0),
    byPage: finish(pages).filter((r) => r.leads > 0),
    byChannel: finish(channels),
    totalLeads: leads.length,
  };
}
