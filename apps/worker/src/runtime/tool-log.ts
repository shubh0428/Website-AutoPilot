// One tool_call event per real call to an outside service or to the client's own site, so the live
// console can show what the system is doing right now. A per run cap and a sampler keep a 200 page
// crawl from flooding the stream: the first 5 calls of a kind, then every 10th, then the last one,
// and always every failure.
import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentName, ToolCallPayload } from "@autopilot/core";
import type { AgentReporter } from "./emitter";
import { log } from "./log";

/** At most this many tool_call events per job run (live console contract). */
export const TOOL_CALL_CAP = 200;
/** Every call of a repeated kind is shown until this many have been shown. */
export const SAMPLE_HEAD = 5;
/** After the head, one call in this many is shown. */
export const SAMPLE_EVERY = 10;

const DETAIL_MAX = 200;
const CODE_MAX_LINES = 40;
const CODE_MAX_CHARS = 4000;

export interface ToolStep {
  connector: ToolCallPayload["connector"];
  /** Short verb phrase in plain English: "open pull request", "read page". */
  action: string;
  /** What the call acted on: a URL, a branch, "owner/repo#12". */
  target?: string;
  /** Plain English sentence shown when the call works. */
  message: string;
  /** Plain English sentence shown when the call fails. */
  failMessage?: string;
  /** One short technical line, never a stack trace and never a secret. */
  detail?: string;
  code?: ToolCallPayload["code"];
  /** The agent the step belongs to. Defaults to the log's current agent. */
  agent?: AgentName;
  /** Calls of the same repeated kind share a group, so only a sample of them is shown. */
  sample?: string;
  /** Turns a thrown error into a plain reason, for connectors with their own error classes. */
  onError?: (err: unknown) => ToolOutcome;
}

/** What the result of a call adds to the step. */
export interface ToolOutcome extends Partial<ToolStep> {
  ok?: boolean;
}

/** Whether the nth call of a repeated kind is shown now or held back as the possible last one. */
export function sampleChoice(n: number, head = SAMPLE_HEAD, every = SAMPLE_EVERY): "show" | "hold" {
  if (n <= head) return "show";
  return n % every === 0 ? "show" : "hold";
}

/** The sentence the owner reads for one step. */
export function toolMessage(
  step: Pick<ToolStep, "message" | "failMessage" | "action" | "target">,
  ok: boolean,
): string {
  if (ok) return step.message;
  if (step.failMessage) return step.failMessage;
  return `Could not ${step.action}${step.target ? ` (${step.target})` : ""}`;
}

/** Anything that looks like a credential, replaced before a line is stored. */
const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----)?/g, "[removed]"],
  [/\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{8,}/g, "[removed]"],
  [/\bsk-[A-Za-z0-9_-]{8,}/g, "[removed]"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}/g, "[removed]"],
  [/\b[Bb]earer\s+[A-Za-z0-9._~+/-]{8,}=*/g, "Bearer [removed]"],
  [/\b([a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:[^\s/@]+@/gi, "$1[removed]@"],
  [
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|pwd|signature|apikey)(["']?\s*[=:]\s*)\S+/gi,
    "$1$2[removed]",
  ],
];

/** Removes anything that looks like a credential. Used on every detail line and every snippet. */
export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of SECRETS) out = out.replace(pattern, replacement);
  return out;
}

/** The first line of a reason, with credentials removed, short enough for the stream. */
export function shortDetail(text: string | undefined | null): string | undefined {
  if (!text) return undefined;
  const first = redact(String(text)).split("\n")[0]!.trim();
  if (!first) return undefined;
  return first.length > DETAIL_MAX ? `${first.slice(0, DETAIL_MAX - 3)}...` : first;
}

/** The short technical reason behind a thrown value. Never a stack trace. */
export function reasonOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === "string" ? err : "unknown error";
}

const LANGUAGE_BY_EXT: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  html: "html",
  htm: "html",
  css: "css",
  scss: "css",
  md: "markdown",
  mdx: "markdown",
  xml: "xml",
  yml: "yaml",
  yaml: "yaml",
  txt: "text",
  php: "php",
  py: "python",
  rb: "ruby",
  liquid: "liquid",
  astro: "astro",
  svelte: "svelte",
  vue: "vue",
  diff: "diff",
};

export function languageOf(path: string): string | undefined {
  return LANGUAGE_BY_EXT[path.split(".").pop()?.toLowerCase() ?? ""];
}

/** The code the owner sees for one file. */
export type CodeSnippet = NonNullable<ToolCallPayload["code"]>;

/** At most 40 lines of a file, with a clear marker when the rest is cut off. */
export function codeSnippet(path: string, content: string, maxLines = CODE_MAX_LINES): CodeSnippet {
  const lines = redact(content).split("\n");
  const kept = lines.slice(0, maxLines);
  let snippet = kept.join("\n");
  if (snippet.length > CODE_MAX_CHARS)
    snippet = `${snippet.slice(0, CODE_MAX_CHARS)}\n... the rest is cut off`;
  else if (lines.length > maxLines) snippet += `\n... ${lines.length - maxLines} more lines are not shown`;
  const language = languageOf(path);
  return language ? { path, language, snippet } : { path, snippet };
}

/** The code the owner sees for a change: the main changed file, at most 40 lines of its new content. */
export function changeCode(files: { path: string; content?: string | null }[]): CodeSnippet | undefined {
  const written = files.find((f) => typeof f.content === "string" && f.content.length > 0);
  if (written) return codeSnippet(written.path, written.content!);
  const first = files[0];
  if (!first) return undefined;
  return { path: first.path, snippet: "This file is removed." };
}

interface Entry {
  agent: AgentName;
  message: string;
  payload: ToolCallPayload;
}

/**
 * Collects the steps of one job run and writes them as tool_call events.
 * Telemetry never breaks a job: a failed write is logged and dropped.
 */
export class ToolLog {
  private readonly counts = new Map<string, number>();
  private readonly held = new Map<string, Entry>();
  private sent = 0;
  private dropped = 0;

  constructor(
    private readonly reporter: AgentReporter,
    private agent: AgentName = "Conductor",
    private readonly cap = TOOL_CALL_CAP,
  ) {}

  /** The agent later steps belong to when the step does not name one. */
  setAgent(agent: AgentName): void {
    this.agent = agent;
  }

  get stats(): { sent: number; dropped: number; held: number } {
    return { sent: this.sent, dropped: this.dropped, held: this.held.size };
  }

  /** Runs one call, times it, writes one event, and re-raises any error after writing the failed event. */
  async run<T>(step: ToolStep, fn: () => Promise<T>, after?: (out: T) => ToolOutcome): Promise<T> {
    const startedAt = Date.now();
    try {
      const out = await fn();
      const extra = after?.(out) ?? {};
      await this.record({ ...step, ...extra }, extra.ok ?? true, Date.now() - startedAt);
      return out;
    } catch (err) {
      const extra = step.onError?.(err) ?? {};
      await this.record(
        { ...step, ...extra, detail: extra.detail ?? shortDetail(reasonOf(err)) },
        false,
        Date.now() - startedAt,
      );
      throw err;
    }
  }

  /** Writes an event for a step that has already happened. */
  note(step: ToolStep & { ok?: boolean; ms?: number }): Promise<void> {
    return this.record(step, step.ok ?? true, step.ms);
  }

  private async record(step: ToolStep, ok: boolean, ms?: number): Promise<void> {
    const payload: ToolCallPayload = { connector: step.connector, action: step.action, ok };
    if (step.target) payload.target = step.target;
    if (ms !== undefined) payload.ms = ms;
    const detail = shortDetail(step.detail);
    if (detail) payload.detail = detail;
    if (step.code) payload.code = step.code;
    const entry: Entry = { agent: step.agent ?? this.agent, message: toolMessage(step, ok), payload };
    if (step.sample) {
      const n = (this.counts.get(step.sample) ?? 0) + 1;
      this.counts.set(step.sample, n);
      if (ok && sampleChoice(n) === "hold") {
        this.held.set(step.sample, entry);
        return;
      }
      this.held.delete(step.sample);
    }
    await this.send(entry);
  }

  private async send(entry: Entry): Promise<void> {
    if (this.sent >= this.cap) {
      this.dropped++;
      return;
    }
    this.sent++;
    try {
      await this.reporter.emit(entry.agent, "tool_call", entry.message, {
        payload: entry.payload as unknown as Record<string, unknown>,
      });
    } catch (err) {
      log.warn("tool log: event not written", { error: reasonOf(err) });
    }
  }

  /** Writes the last held back step of every repeated kind, then says how much the cap left out. */
  async flush(): Promise<void> {
    const last = [...this.held.values()];
    this.held.clear();
    for (const entry of last) await this.send(entry);
    if (this.dropped > 0) {
      const left = this.dropped;
      this.dropped = 0;
      await this.reporter
        .emit(
          this.agent,
          "thought_summary",
          `This run had more steps than the console shows: ${left} came after the first ${this.cap}.`,
        )
        .catch((err: unknown) => log.warn("tool log: summary not written", { error: reasonOf(err) }));
    }
  }
}

const store = new AsyncLocalStorage<ToolLog>();

/** Runs a job graph with a tool log every connector call can find, and flushes it at the end. */
export async function withToolLog<T>(tools: ToolLog, fn: () => Promise<T>): Promise<T> {
  return store.run(tools, async () => {
    try {
      return await fn();
    } finally {
      await tools.flush();
    }
  });
}

/** The tool log of the job running right now, if there is one. */
export function currentToolLog(): ToolLog | null {
  return store.getStore() ?? null;
}

/** Runs fn with a tool log in scope: the job's own one, or a fresh one for callers outside a graph. */
export async function inToolLog<T>(
  reporter: AgentReporter | null | undefined,
  agent: AgentName,
  fn: () => Promise<T>,
): Promise<T> {
  if (store.getStore() || !reporter) return fn();
  return withToolLog(new ToolLog(reporter, agent), fn);
}
