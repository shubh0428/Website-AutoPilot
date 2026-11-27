import { factLabel } from "@/components/facts/fact-format";

// Plain words for audit_log rows. Actions come from RPCs ("kill_switch.on") and from the change
// triggers ("<table>.<insert|update|delete>", reason "Changed: field, field").

const ACTION_PLAIN: Record<string, string> = {
  "org.created": "Created the workspace",
  "kill_switch.on": "Turned the kill switch on",
  "kill_switch.off": "Turned the kill switch off",
  "approval.approved": "Approved a change",
  "approval.rejected": "Rejected a change",
  "agent.paused": "Paused an agent",
  "agent.resumed": "Resumed an agent",
  "sites.insert": "Added a site",
  "sites.update": "Changed site settings",
  "sites.delete": "Deleted a site",
  "facts.insert": "Added a fact",
  "facts.update": "Changed a fact",
  "facts.delete": "Removed a fact",
  "fact_conflicts.insert": "Logged a fact conflict",
  "fact_conflicts.update": "Settled a fact conflict",
  "fact_conflicts.delete": "Removed a fact conflict",
  "rule_overrides.insert": "Changed how a rule runs",
  "rule_overrides.update": "Changed how a rule runs",
  "rule_overrides.delete": "Put a rule back to its default",
  "org_members.insert": "Added a team member",
  "org_members.update": "Changed a team member's role",
  "org_members.delete": "Removed a team member",
  "org_invites.insert": "Invited someone",
  "org_invites.update": "Updated an invite",
  "org_invites.delete": "Removed an invite",
  "connections.insert": "Added a connection",
  "connections.update": "Changed a connection",
  "connections.delete": "Removed a connection",
  "db_table_map.insert": "Mapped a database table",
  "db_table_map.update": "Changed a database table mapping",
  "db_table_map.delete": "Removed a database table mapping",
  "brand_kits.insert": "Saved the brand kit",
  "brand_kits.update": "Changed the brand kit",
  "brand_kits.delete": "Removed the brand kit",
  "competitors.insert": "Added a competitor",
  "competitors.update": "Changed a competitor",
  "competitors.delete": "Removed a competitor",
  "content_calendar.insert": "Suggested a content topic",
  "content_calendar.update": "Changed a content topic",
  "content_calendar.delete": "Removed a content topic",
  "issues.insert": "Logged an issue",
  "issues.update": "Changed an issue",
  "issues.delete": "Removed an issue",
};

const FIELD_PLAIN: Record<string, string> = {
  approval_mode: "approval mode",
  daily_budget_usd: "daily budget",
  auto_merge: "auto merge",
  kill_switch: "kill switch",
  autopilot_enabled: "autopilot",
  trust_month_started: "trust month",
  confirmed_by: "who confirmed it",
  confirmed_at: "confirmed date",
  valid_from: "value date",
  source_url: "source link",
  target_query: "target search",
  publish_at: "publish date",
  accepted_at: "accepted date",
  last_checked_at: "last check",
  enabled: "on or off",
};

export function actionLabel(action: string): string {
  const known = ACTION_PLAIN[action];
  if (known) return known;
  const words = action.replace(/[._]+/g, " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : action;
}

/** "Changed: approval_mode, daily_budget_usd" becomes "Changed approval mode and daily budget". */
export function reasonLabel(reason: string): string {
  const m = /^Changed:\s*(.+)$/.exec(reason);
  if (!m) return reason;
  const fields = m[1]!
    .split(",")
    .map((f) => f.trim())
    .filter(Boolean)
    .map((f) => FIELD_PLAIN[f] ?? f.replace(/_/g, " "));
  if (fields.length === 0) return reason;
  const list =
    fields.length === 1 ? fields[0] : `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
  return `Changed ${list}`;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Fact keys read as words ("office_address" becomes "Office address"); ids are hidden. */
export function targetLabel(action: string, target: string | null): string | null {
  if (!target || UUID.test(target)) return null;
  return action.startsWith("facts.") || action.startsWith("fact_conflicts.") ? factLabel(target) : target;
}

/**
 * Actors are agent names, "system", or a user id. User ids show as You or the member's email;
 * an id that is no longer a member shows as a former member.
 */
export function actorLabel(actor: string, userId: string, emails: Record<string, string>): string {
  if (actor === userId) return "You";
  if (UUID.test(actor)) return emails[actor] ?? `Former member ${actor.slice(0, 8)}`;
  return actor ? actor[0]!.toUpperCase() + actor.slice(1) : actor;
}
