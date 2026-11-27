import type { AgentName, Tier } from "@autopilot/core";
import type { DiffFile } from "@/components/diff-viewer";

export interface FixMetrics {
  botWords?: number;
  lighthousePerf?: number;
  schemaErrors?: number;
  lcpMs?: number;
  screenshot?: string;
}

export interface JudgeCheck {
  name: string;
  before?: number | string | null;
  after?: number | string | null;
  passed: boolean;
  detailPlain?: string;
}

export interface PendingApproval {
  id: string;
  createdAt: string;
  fixId: string;
  tier: Tier;
  agent: AgentName;
  title: string;
  why: string;
  prUrl: string | null;
  previewUrl: string | null;
  files: DiffFile[];
  judge: { passed: boolean | null; summary: string | null; checks: JudgeCheck[] };
  before: FixMetrics;
  after: FixMetrics;
}

export interface DecidedApproval {
  id: string;
  fixId: string;
  status: "approved" | "rejected" | "expired";
  decidedAt: string | null;
  reason: string | null;
  channel: string;
  tier: Tier;
  agent: AgentName;
  title: string;
}

export const TIER_NAME: Record<Tier, string> = { green: "Green", amber: "Amber", red: "Red" };

/** Tier colour as a token class for text, border and the 2 px top border. Never fills (DESIGN.md). */
export const TIER_TONE: Record<Tier, { text: string; border: string; top: string }> = {
  green: { text: "text-ok", border: "border-ok/50", top: "border-t-ok" },
  amber: { text: "text-warn", border: "border-warn/50", top: "border-t-warn" },
  red: { text: "text-bad", border: "border-bad/50", top: "border-t-bad" },
};
