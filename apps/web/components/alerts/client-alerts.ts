import type { AgentEventRow } from "@/lib/rows";

/**
 * Which moments on the client's own site are worth interrupting someone for, and what to say. Everything
 * else an agent does, the thinking, the tool calls, the status lines, belongs in the Live Console and is
 * deliberately not shown here: a popup for every step is noise, and noise gets switched off.
 */
export type AlertKind = "finding" | "waiting_approval" | "published" | "rolled_back";

export interface ClientAlert {
  id: string;
  kind: AlertKind;
  /** One sentence, written the way the Issues tab writes them. */
  message: string;
  createdAt: string;
  /** The screen that answers the question the popup raises. */
  href: string;
  tone: "default" | "error";
}

const SHOWN: Record<AlertKind, { tone: "default" | "error"; screen: string }> = {
  finding: { tone: "default", screen: "issues" },
  waiting_approval: { tone: "default", screen: "approvals" },
  published: { tone: "default", screen: "changes" },
  rolled_back: { tone: "error", screen: "changes" },
};

const isAlertKind = (k: string): k is AlertKind => k in SHOWN;

/**
 * The design team's agents. A finding from one of them is about how the site looks, so the popup has to
 * open the Design tab: sending someone to the Issues tab to look for a new design would be a dead end.
 */
const DESIGN_AGENTS = new Set(["Muse", "Wayfinder", "Composer", "Animator", "Critic", "Guard", "Builder"]);

const isDesignEvent = (row: AgentEventRow): boolean => DESIGN_AGENTS.has(String(row.agent ?? ""));

/**
 * Work we did on Autopilot Core itself, never on the client's site. These rows exist because the same
 * event log records our own runs, and a client must never be told about a bug we fixed in our product.
 */
function isAboutOurOwnProduct(row: AgentEventRow): boolean {
  const payload = (row.payload ?? {}) as Record<string, unknown>;
  if (payload.internal === true || payload.audience === "staff") return true;
  // The "Run test job" button makes a pretend finding to show the floor working. It belongs in the
  // console, where the owner can see what they just started, but it is not a real problem on their
  // site so it must never arrive as a popup saying one was found.
  if (payload.demo === true) return true;
  // A row that names no site is platform wide work, not this client's site. A row that was simply read
  // without its site column is not treated as internal: silently hiding everything would be worse.
  return row.site_id === null || row.site_id === "";
}

/**
 * The sentence a person reads. The log is written for the Live Console, where the agent's name is
 * already on screen, so here the wording is turned around to say what happened to their site.
 */
export function alertMessage(row: AgentEventRow): string {
  const text = String(row.message_plain ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!text) return "";
  switch (row.kind) {
    case "finding":
      // A design finding already reads as a sentence about their site, so the label would fight it.
      return isDesignEvent(row) ? text : `Found on your site: ${text}`;
    case "waiting_approval":
      // "Draft saved, waiting for your approval: Publish X" reads better as the thing itself.
      return `Ready for your approval: ${afterColon(text)}`;
    case "published":
      return `Now live on your site: ${afterColon(text)}`;
    case "rolled_back":
      return `Undone on your site: ${afterColon(text)}`;
    default:
      return text;
  }
}

/** The part after a leading label, so "Live: Publish X" reads as "Publish X". */
const afterColon = (s: string) => {
  const i = s.indexOf(": ");
  return i > 0 && i < 40 ? s.slice(i + 2) : s;
};

/**
 * The popups to show for a batch of events, newest last. Driven entirely by the event log, so a brand
 * onboarded tomorrow gets the same popups with nothing to configure.
 */
export function clientAlerts(rows: AgentEventRow[], basePath: string): ClientAlert[] {
  const out: ClientAlert[] = [];
  for (const row of rows) {
    const kind = String(row.kind ?? "");
    if (!isAlertKind(kind)) continue;
    if (isAboutOurOwnProduct(row)) continue;
    const message = alertMessage(row);
    if (!message) continue;
    out.push({
      id: String(row.id),
      kind,
      message,
      createdAt: String(row.created_at),
      href: `${basePath}/${isDesignEvent(row) && kind === "finding" ? "design" : SHOWN[kind].screen}`,
      tone: SHOWN[kind].tone,
    });
  }
  return out;
}
