import type { Db, JobMessage, LLM, Storage, Site } from "@autopilot/core";
import type { Emitter } from "./emitter";
import type { CostMeter } from "./llm";

export interface JobContext {
  db: Db;
  msg: JobMessage;
  runId: string | null;
  site: Site | null;
  emitter: Emitter | null;
  llm: { strong: LLM; mid: LLM; fast: LLM };
  meter: CostMeter;
  storage: Storage;
  signal: AbortSignal;
  budget: { maxUsd: number; spentUsd(): number };
}

export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown>>;

export function siteFromRow(r: Record<string, unknown>): Site {
  return {
    id: String(r.id),
    orgId: String(r.org_id),
    url: String(r.url),
    domain: String(r.domain),
    name: String(r.name),
    status: r.status as Site["status"],
    autopilotEnabled: Boolean(r.autopilot_enabled),
    killSwitch: Boolean(r.kill_switch),
    timezone: String(r.timezone ?? "UTC"),
    language: String(r.language ?? "en"),
    niche: (r.niche as string | null) ?? null,
    approvalMode: (r.approval_mode as Site["approvalMode"]) ?? "strict",
    trustMonthStarted: (r.trust_month_started as string | null) ?? null,
  };
}
