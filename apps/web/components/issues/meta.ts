import { isAgentName, type AgentName, type Severity, type Tier } from "@autopilot/core";

// Shared by the Home page and the issue board (server and client).

export const ISSUE_STATUSES = [
  "open",
  "fixing",
  "awaiting_approval",
  "fixed",
  "wont_fix",
  "regressed",
] as const;
export type IssueStatus = (typeof ISSUE_STATUSES)[number];

export const STATUS_LABEL: Record<IssueStatus, string> = {
  open: "Open",
  fixing: "Fixing",
  awaiting_approval: "Awaiting approval",
  fixed: "Fixed",
  wont_fix: "Won't fix",
  regressed: "Regressed",
};

/** Statuses that still need work. */
export const UNRESOLVED: readonly IssueStatus[] = ["open", "fixing", "awaiting_approval", "regressed"];

export const SEVERITIES: readonly Severity[] = ["critical", "high", "medium", "low"];
export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};
const SEVERITY_RANK: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export const TIER_NAMES: readonly Tier[] = ["green", "amber", "red"];
export const TIER_SHORT: Record<Tier, string> = { green: "Green", amber: "Amber", red: "Red" };
const TIER_RANK: Record<Tier, number> = { green: 0, amber: 1, red: 2 };

export interface IssueSnippet {
  label: string;
  text: string;
}

export interface IssueEvidence {
  urls: string[];
  snippets: IssueSnippet[];
  numbers: [string, string][];
  screenshots: number;
  verified: boolean;
}

export interface IssueFix {
  id: string;
  status: string;
  title: string;
  prUrl: string | null;
  previewUrl: string | null;
}

export interface IssueView {
  id: string;
  ruleId: string;
  ruleName: string;
  family: string;
  costText: string;
  severity: Severity;
  title: string;
  pageUrl: string | null;
  owner: AgentName | null;
  ownerName: string;
  tier: Tier;
  status: IssueStatus;
  evidence: IssueEvidence;
  firstSeenAt: string;
  lastSeenAt: string;
  fix: IssueFix | null;
}

export const isIssueStatus = (v: unknown): v is IssueStatus =>
  typeof v === "string" && (ISSUE_STATUSES as readonly string[]).includes(v);

export const isSeverity = (v: unknown): v is Severity =>
  typeof v === "string" && (SEVERITIES as readonly string[]).includes(v);

export const isTier = (v: unknown): v is Tier =>
  typeof v === "string" && (TIER_NAMES as readonly string[]).includes(v);

export function agentOf(name: string): AgentName | null {
  return isAgentName(name) ? name : null;
}

/** Severity first, then tier (green first, it ships soonest), then most recently seen. */
export function compareIssues(a: IssueView, b: IssueView): number {
  return (
    SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
    TIER_RANK[a.tier] - TIER_RANK[b.tier] ||
    b.lastSeenAt.localeCompare(a.lastSeenAt)
  );
}

/** "rawWords" or "raw_words" to "Raw words". */
export function numberLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "/services" for a page address; "Whole site" when the issue is not about one page. */
export function pagePath(url: string | null): string {
  if (!url) return "Whole site";
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}

/** Reads the evidence jsonb defensively: it is written by the worker and may miss fields. */
export function parseEvidence(raw: unknown, fallbackVerified: boolean): IssueEvidence {
  const e = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const urls = Array.isArray(e.urls) ? e.urls.filter((u): u is string => typeof u === "string") : [];
  const snippets = Array.isArray(e.snippets)
    ? e.snippets.flatMap((s) => {
        if (!s || typeof s !== "object") return [];
        const { label, text } = s as Record<string, unknown>;
        return typeof text === "string" ? [{ label: typeof label === "string" ? label : "", text }] : [];
      })
    : [];
  const numbers =
    e.numbers && typeof e.numbers === "object"
      ? Object.entries(e.numbers as Record<string, unknown>).flatMap(([k, v]): [string, string][] =>
          typeof v === "number" ? [[k, v.toLocaleString("en")]] : typeof v === "string" ? [[k, v]] : [],
        )
      : [];
  return {
    urls,
    snippets,
    numbers,
    screenshots: Array.isArray(e.screenshots) ? e.screenshots.length : 0,
    verified: typeof e.verified === "boolean" ? e.verified : fallbackVerified,
  };
}

/** Day and month, in UTC so the server and the browser render the same text. */
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
