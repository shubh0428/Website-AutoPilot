// Live console: turning raw agent_events rows into something a non technical owner can read.
// Everything here is pure so it can be unit tested without a browser. `payload` is jsonb, so every
// field arrives as unknown and is validated before it reaches the screen.
import type { AgentEventKind, AgentName } from "@autopilot/core";
// Relative paths to lib: these modules run in the unit tests, which have no path alias.
import { clockTime, toMs } from "../../lib/format";
import type { AgentEventRow } from "../../lib/rows";

/** Outside services a step can touch. The worker sends the key, the owner reads the label. */
export const CONNECTOR_LABELS = {
  github: "GitHub",
  vercel: "Vercel",
  gsc: "Search Console",
  ga4: "Google Analytics",
  gbp: "Google Business Profile",
  indexnow: "IndexNow",
  bing: "Bing",
  anthropic: "Claude",
  openai: "ChatGPT",
  gemini: "Gemini",
  perplexity: "Perplexity",
  serp: "Search results",
  database: "Autopilot database",
  cms: "Your content system",
  edge: "Your edge rules",
  email: "Email",
  whatsapp: "WhatsApp",
  stripe: "Stripe",
  site: "Your website",
} as const;

export type ConnectorId = keyof typeof CONNECTOR_LABELS;

const MAX_MESSAGE = 240;
const MAX_DETAIL = 200;
const MAX_TARGET = 200;
const MAX_PATH = 160;
const MAX_FILES = 20;
/** The contract caps a snippet at 40 lines; anything longer is cut here too. */
export const MAX_CODE_LINES = 40;

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? `${trimmed.slice(0, max)}...` : trimmed;
}

function duration(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined;
}

/**
 * Plain English name of the service a step touched. Unknown keys still get a readable label so a
 * connector the worker adds later does not show up as nothing.
 */
export function connectorLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim().toLowerCase();
  if (!key) return null;
  if (key in CONNECTOR_LABELS) return CONNECTOR_LABELS[key as ConnectorId];
  if (!/^[a-z0-9][a-z0-9 ._]{0,23}$/.test(key)) return null;
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export interface CodeBlock {
  path: string;
  language?: string;
  snippet: string;
  /** Lines cut off the end of the snippet, so the row can say how much is hidden. */
  extraLines: number;
}

export function parseCode(value: unknown): CodeBlock | null {
  const v = asObject(value);
  if (!v) return null;
  const raw = typeof v.snippet === "string" ? v.snippet.replace(/\s+$/, "") : "";
  if (!raw.trim()) return null;
  const lines = raw.split("\n");
  const shown = lines.slice(0, MAX_CODE_LINES);
  const language = text(v.language, 20);
  return {
    path: text(v.path, MAX_PATH) ?? "Unnamed file",
    language: language && /^[a-z0-9+#.]{1,20}$/i.test(language) ? language.toLowerCase() : undefined,
    snippet: shown.join("\n"),
    extraLines: Math.max(0, lines.length - shown.length),
  };
}

export interface ToolCall {
  /** Label of the outside service, or null when the payload did not name one. */
  connector: string | null;
  action?: string;
  target?: string;
  ok: boolean;
  ms?: number;
  detail?: string;
}

export function parseToolCall(payload: unknown): ToolCall | null {
  const p = asObject(payload);
  if (!p) return null;
  const call: ToolCall = {
    connector: connectorLabel(p.connector),
    action: text(p.action, 80),
    target: text(p.target, MAX_TARGET),
    ok: p.ok !== false,
    ms: duration(p.ms),
    detail: text(p.detail, MAX_DETAIL),
  };
  const empty = !call.connector && !call.action && !call.target && !call.detail && call.ms === undefined;
  return empty && call.ok ? null : call;
}

export function parseFiles(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const f of value) {
    const path = text(f, MAX_PATH);
    if (path) out.push(path);
    if (out.length === MAX_FILES) break;
  }
  return out;
}

/** How loud a row is: quiet steps, normal findings, highlighted changes, errors in the error colour. */
export type RowTone = "quiet" | "normal" | "highlight" | "error";

export interface ConsoleRow {
  id: string;
  at: string;
  agent: AgentName;
  kind: AgentEventKind;
  tone: RowTone;
  message: string;
  connector: string | null;
  target?: string;
  detail?: string;
  ms?: number;
  ok: boolean;
  code: CodeBlock | null;
  files: string[];
}

const HIGHLIGHT_KINDS: AgentEventKind[] = ["change_proposed", "published", "waiting_approval"];
const WORKING_KINDS: AgentEventKind[] = ["status", "thought_summary", "tool_call", "metric"];
const CHANGE_KINDS: AgentEventKind[] = ["change_proposed", "published", "waiting_approval", "rolled_back"];

function tone(kind: AgentEventKind, ok: boolean): RowTone {
  if (kind === "error" || kind === "rolled_back" || !ok) return "error";
  if (HIGHLIGHT_KINDS.includes(kind)) return "highlight";
  if (kind === "finding") return "normal";
  return "quiet";
}

/** A sentence for rows the worker did not describe, including a step that could not reach a service. */
function fallbackMessage(
  agent: AgentName,
  kind: AgentEventKind,
  call: ToolCall | null,
  code: CodeBlock | null,
) {
  if (call) {
    const where = call.connector ?? "your website";
    if (!call.ok) return `${agent} could not ${call.action ?? "reach"} ${where} yet.`;
    return call.action ? `${agent} used ${where} to ${call.action}.` : `${agent} used ${where}.`;
  }
  if (code) return `${agent} wrote changes in ${code.path}.`;
  if (kind === "error") return `${agent} hit a problem.`;
  return `${agent} sent an update with no words.`;
}

export function toConsoleRow(event: AgentEventRow): ConsoleRow {
  const payload = asObject(event.payload);
  const call = parseToolCall(payload);
  const code = parseCode(payload?.code);
  const ok = call ? call.ok : event.kind !== "error";
  return {
    id: event.id,
    at: event.created_at,
    agent: event.agent,
    kind: event.kind,
    tone: tone(event.kind, ok),
    message: text(event.message_plain, MAX_MESSAGE) ?? fallbackMessage(event.agent, event.kind, call, code),
    connector: call?.connector ?? connectorLabel(payload?.connector),
    target: call?.target ?? text(payload?.target, MAX_TARGET),
    detail: call?.detail ?? text(payload?.detail, MAX_DETAIL),
    ms: call?.ms,
    ok,
    code,
    files: parseFiles(payload?.files),
  };
}

export type FilterId = "all" | "working" | "changes" | "problems" | "errors";

export const FILTERS: { id: FilterId; label: string; hint: string }[] = [
  { id: "all", label: "All", hint: "Every step" },
  { id: "working", label: "Working", hint: "Steps the agents are taking" },
  { id: "changes", label: "Changes", hint: "Changes written, waiting or live" },
  { id: "problems", label: "Problems", hint: "Problems found on your site" },
  { id: "errors", label: "Errors", hint: "Steps that failed" },
];

export function matchesFilter(row: ConsoleRow, filter: FilterId): boolean {
  switch (filter) {
    case "all":
      return true;
    case "working":
      return row.tone !== "error" && WORKING_KINDS.includes(row.kind);
    case "changes":
      return CHANGE_KINDS.includes(row.kind);
    case "problems":
      return row.kind === "finding";
    case "errors":
      return row.tone === "error";
  }
}

/**
 * Newest first, no duplicates, capped. Realtime and REST format timestamps differently, so times are
 * compared through `toMs`.
 */
export function mergeEvents(
  current: AgentEventRow[],
  incoming: AgentEventRow[],
  max: number,
): AgentEventRow[] {
  const seen = new Set(current.map((e) => e.id));
  const fresh = incoming.filter((e) => e && !seen.has(e.id) && isClientVisible(e) && seen.add(e.id));
  if (!fresh.length) return current;
  return [...fresh, ...current].sort((a, b) => toMs(b.created_at) - toMs(a.created_at)).slice(0, max);
}

/**
 * Work on Autopilot Core itself, never on this client's site. The console is read by clients, so our own
 * maintenance stays out of it: a client should never read about a bug we fixed in our own product.
 * Rows are marked by the worker; a row with no mark is ordinary work on their site and is shown.
 */
export function isClientVisible(event: AgentEventRow): boolean {
  const payload = (event.payload ?? {}) as Record<string, unknown>;
  return payload.internal !== true && payload.audience !== "staff";
}

/** The visible log as plain text, for the owner to paste into a support message. */
export function rowsToText(rows: ConsoleRow[], time: (iso: string) => string = clockTime): string {
  return rows
    .map((row) => {
      const head = [time(row.at), row.agent, row.connector ? `[${row.connector}]` : null, row.message]
        .filter(Boolean)
        .join("  ");
      const extra: string[] = [];
      if (row.target) extra.push(`    ${row.target}`);
      if (row.detail) extra.push(`    ${row.detail}`);
      if (row.code) {
        extra.push(`    ${row.code.path}`);
        for (const line of row.code.snippet.split("\n")) extra.push(`    ${line}`);
        if (row.code.extraLines) extra.push(`    and ${row.code.extraLines} more lines`);
      }
      return [head, ...extra].join("\n");
    })
    .join("\n");
}
