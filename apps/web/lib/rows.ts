import type { AgentEventKind, AgentName, AgentState } from "@autopilot/core";

export interface AgentStatusRow {
  id: string;
  site_id: string;
  agent: AgentName;
  state: AgentState;
  current_task_plain: string | null;
  progress: number | null;
  run_id: string | null;
  blocked_by: string | null;
  paused: boolean;
  last_event_at: string | null;
  today_fixed: number;
  today_found: number;
  counters_date: string;
  last_change: { label: string; href?: string } | null;
}

export interface AgentEventRow {
  id: string;
  created_at: string;
  site_id: string;
  run_id: string | null;
  agent: AgentName;
  kind: AgentEventKind;
  message_plain: string;
  payload: Record<string, unknown>;
}

export interface SiteRow {
  id: string;
  org_id: string;
  url: string;
  domain: string;
  name: string;
  status: string;
  autopilot_enabled: boolean;
  kill_switch: boolean;
  approval_mode: string;
  trust_month_started: string | null;
  timezone: string;
}
