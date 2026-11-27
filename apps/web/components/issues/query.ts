import type { Severity, Tier } from "@autopilot/core";
import {
  compareIssues,
  isIssueStatus,
  isSeverity,
  isTier,
  pagePath,
  type IssueStatus,
  type IssueView,
} from "./meta";

// The issue board's state lives in the URL: these are its parameters.

export const SORTS = ["severity", "newest", "last_seen", "page"] as const;
export type Sort = (typeof SORTS)[number];
export const SORT_LABEL: Record<Sort, string> = {
  severity: "Most serious first",
  newest: "Newest first",
  last_seen: "Recently seen",
  page: "By page",
};
export const PAGE_SIZE = 25;

export interface BoardQuery {
  view: "table" | "kanban";
  q: string;
  status: IssueStatus | null;
  severity: Severity | null;
  family: string | null;
  tier: Tier | null;
  agent: string | null;
  sort: Sort;
  page: number;
}

type RawParams = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() || null;

export function parseQuery(sp: RawParams): BoardQuery {
  const status = one(sp.status);
  const severity = one(sp.severity);
  const tier = one(sp.tier);
  const sort = one(sp.sort);
  const page = Number.parseInt(one(sp.page) ?? "1", 10);
  return {
    view: one(sp.view) === "kanban" ? "kanban" : "table",
    q: (one(sp.q) ?? "").slice(0, 200),
    status: isIssueStatus(status) ? status : null,
    severity: isSeverity(severity) ? severity : null,
    family: one(sp.family),
    tier: isTier(tier) ? tier : null,
    agent: one(sp.agent),
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as Sort) : "severity",
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

export function applyQuery(all: IssueView[], q: BoardQuery): IssueView[] {
  const needle = q.q.toLowerCase();
  const list = all.filter(
    (i) =>
      (!q.status || i.status === q.status) &&
      (!q.severity || i.severity === q.severity) &&
      (!q.family || i.family === q.family) &&
      (!q.tier || i.tier === q.tier) &&
      (!q.agent || i.ownerName === q.agent) &&
      (!needle ||
        i.title.toLowerCase().includes(needle) ||
        i.ruleId.toLowerCase().includes(needle) ||
        i.ruleName.toLowerCase().includes(needle) ||
        (i.pageUrl ?? "").toLowerCase().includes(needle)),
  );
  switch (q.sort) {
    case "severity":
      return list.sort(compareIssues);
    case "newest":
      return list.sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt) || compareIssues(a, b));
    case "last_seen":
      return list.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt) || compareIssues(a, b));
    case "page":
      return list.sort(
        (a, b) => pagePath(a.pageUrl).localeCompare(pagePath(b.pageUrl)) || compareIssues(a, b),
      );
  }
}
