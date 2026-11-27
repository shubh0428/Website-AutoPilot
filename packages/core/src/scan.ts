// Free scan result contract (spec section 24 and capability C17). Stored in free_scans.result
// and rendered by /scan/[id]. Every claim carries evidence and a VERIFIED or ESTIMATED label.
import type { BotKey } from "./bots";
import type { Evidence, Severity, SiteStack, Tier } from "./types";

export interface ScanIssue {
  ruleId: string;
  family: string;
  name: string;
  severity: Severity;
  tier: Tier;
  titlePlain: string;
  costPlain: string;
  pageUrl?: string;
  evidence: Evidence;
}

export interface BotViewRow {
  url: string;
  humanWords: number;
  bots: { ua: BotKey; words: number }[];
}

export interface AiSnippet {
  prompt: string;
  assistant: string;
  answerExcerpt: string;
  mentioned: boolean;
  competitors: string[];
  citedUrls: string[];
}

export interface FreeScanResult {
  url: string;
  finishedAt: string;
  durationMs: number;
  pagesScanned: number;
  scores: {
    botReadability: number | null; // 0 to 100, ESTIMATED from word counts
    siteHealth: number | null; // 0 to 100
    rulesPassed: number;
    rulesTested: number;
  };
  botView: BotViewRow[];
  issues: ScanIssue[]; // all findings, most severe first
  topIssues: ScanIssue[]; // the 5 shown first
  stack: Omit<SiteStack, "confirmed"> & { evidence: Record<string, string> };
  ai: { status: "done"; snippet: AiSnippet } | { status: "not_run"; reasonPlain: string };
}

/** Realtime Broadcast channel for a free scan (DECISIONS D11). Events: "agent" with AgentEvent-like payloads, "done". */
export const scanChannel = (scanId: string) => `scan:${scanId}`;

export interface ScanBroadcast {
  agent: "Scout" | "Lens" | "Oracle" | "Doctor";
  state: "queued" | "working" | "done" | "blocked" | "error";
  messagePlain: string;
  progress?: number;
  at: string;
}

/** Free scan limits (spec sections 22 and 24). */
export const FREE_SCAN = {
  maxPages: 25,
  keyPages: 5, // home + 4
  perIpPerDay: 5,
  oraclePrompts: 3,
} as const;
