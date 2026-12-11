// The coding agent: proposes a source change when no template can.
//
// Most of the problem library assumes a page is a file. On a site whose pages are drawn in the
// browser from components, that is never true: there is one near empty HTML shell and the heading,
// the images and the copy all live inside components, assembled at run time. Three quarters of the
// open problems on such a site fall through for that one reason.
//
// What this does is narrow on purpose. It is given the problem, the component the page is built
// from, and nothing else. It returns the whole file back, which is then compared against the
// original and rejected unless the change is small and in the right place. It cannot run commands,
// cannot reach the network, and cannot write anywhere: it returns text, and the ordinary pull
// request path takes it from there, through Judge and the approval rules like any other change.

import type { LLM } from "@autopilot/core";
import { untrusted } from "../runtime/llm";

/** What the agent is told about the problem it has to solve. */
export interface CodingTask {
  ruleId: string;
  /** The problem in the words the client reads. */
  problemPlain: string;
  /** The page it was found on. */
  pagePath: string;
  /** Lines the detector recorded, which are the only description of the fault we trust. */
  evidence: string[];
  /** Candidate files, nearest first. */
  files: { path: string; source: string }[];
}

export interface CodingResult {
  path: string;
  content: string;
  /** What was changed, in the words the client reads. */
  summaryPlain: string;
}

/** Refused because the change came back wrong, with the reason a person needs to read. */
export class CodingRefusedError extends Error {
  override name = "CodingRefusedError";
}

/**
 * How much of a file one fix may touch.
 *
 * A fix for a single heading that rewrites half the component is not a fix, it is a rewrite with a
 * fix somewhere inside it, and no reviewer can tell the difference at a glance. Rejecting it is
 * cheaper than approving it and finding out later.
 */
export const MAX_CHANGED_LINES = 40;
/**
 * Files offered per task.
 *
 * Enough for the page, the components it draws with, and the shell every page sits inside, since a
 * fault in a navigation bar or a footer is reported against whichever page it was seen on. Still
 * few enough that the model is choosing between candidates rather than reading a codebase.
 */
export const MAX_FILES = 7;
/** Lines of a single file offered. Past this the file is the problem, not the fix. */
export const MAX_FILE_LINES = 600;

const SYSTEM = [
  "You change one thing in one file of a website's source code, and nothing else.",
  "",
  "You are given a problem found on a live page, the evidence behind it, and the source files the",
  "page is built from. Return the complete new contents of exactly one file.",
  "",
  "Rules you must follow:",
  "- Change as little as possible. Fix the problem and leave everything else alone.",
  "- Never change how the page looks beyond what the problem requires.",
  "- Never remove existing content, props, imports or exports.",
  "- Never add a dependency, a network call, a script tag, or anything that runs at build time.",
  "- Never touch tests, configuration, secrets or environment variables.",
  "- Keep the file's existing style, framework and conventions exactly.",
  "- If the problem cannot be fixed in the files you were given, say so instead of guessing.",
  "",
  "Reply as JSON only, with no other text:",
  '{"path": "the file you changed", "summary": "one plain sentence for the site owner", "content": "the whole new file"}',
  'or {"refused": "why this cannot be fixed in these files"}',
].join("\n");

/** How many lines differ, counted as a reviewer would see them. */
export function changedLines(before: string, after: string): number {
  const a = before.split("\n");
  const b = after.split("\n");
  const inB = new Map<string, number>();
  for (const line of b) inB.set(line, (inB.get(line) ?? 0) + 1);
  let common = 0;
  for (const line of a) {
    const n = inB.get(line) ?? 0;
    if (n > 0) {
      common += 1;
      inB.set(line, n - 1);
    }
  }
  return a.length - common + (b.length - common);
}

/** Things a fix is never allowed to introduce, whatever the problem was. */
const FORBIDDEN: { pattern: RegExp; why: string }[] = [
  { pattern: /\bprocess\.env\b/, why: "it reads environment variables" },
  { pattern: /\b(eval|new Function)\s*\(/, why: "it evaluates code at run time" },
  { pattern: /\bdangerouslySetInnerHTML\b/, why: "it writes raw HTML into the page" },
  { pattern: /\b(fetch|XMLHttpRequest|axios)\b/, why: "it calls out to the network" },
  { pattern: /\brequire\s*\(\s*["'](child_process|fs|net)["']/, why: "it reaches the machine it runs on" },
  { pattern: /<script\b/i, why: "it adds a script tag" },
];

/**
 * Checks a returned file before it is allowed anywhere near a pull request.
 *
 * The model is not trusted here. It is given untrusted page content as input, so a prompt hidden in
 * a client's own page could try to steer it, and the only reliable defence is to judge what came
 * back rather than what it was asked.
 */
export function vetChange(original: string, proposed: string): string | null {
  if (!proposed.trim()) return "the change came back empty";
  const lines = changedLines(original, proposed);
  if (lines === 0) return "nothing was changed";
  if (lines > MAX_CHANGED_LINES)
    return `it rewrote ${lines} lines, and a fix that large cannot be reviewed at a glance`;
  for (const { pattern, why } of FORBIDDEN) {
    if (pattern.test(proposed) && !pattern.test(original)) return `it adds something it should not: ${why}`;
  }
  // Losing exports means losing whatever else imported them, which breaks pages nobody was looking at.
  const exportsOf = (s: string): string[] =>
    [...(s.match(/export\s+(default\s+)?(function|const|class)\s+\w+/g) ?? [])].sort();
  const lost = exportsOf(original).filter((e) => !exportsOf(proposed).includes(e));
  if (lost.length) return `it removed ${lost.length} export${lost.length === 1 ? "" : "s"} the rest of the site may use`;
  return null;
}

/**
 * Asks for one file back, and refuses it unless it passes every check.
 *
 * Returns null when the model says it cannot be done in these files, which is a normal answer worth
 * recording rather than an error: it tells us which problems still need a person.
 */
export async function proposeChange(llm: LLM, task: CodingTask, signal?: AbortSignal): Promise<CodingResult | null> {
  const files = task.files.slice(0, MAX_FILES).map((f) => ({
    ...f,
    source: f.source.split("\n").slice(0, MAX_FILE_LINES).join("\n"),
  }));
  if (!files.length) throw new CodingRefusedError("no source file was found for this page");

  const prompt = [
    `Problem: ${task.problemPlain}`,
    `Rule: ${task.ruleId}`,
    `Page: ${task.pagePath}`,
    "",
    "What the check measured:",
    ...task.evidence.map((e) => `- ${untrusted("evidence", e, 500)}`),
    "",
    ...files.flatMap((f) => [`--- file: ${f.path}`, untrusted("source", f.source, 24_000), ""]),
  ].join("\n");

  const res = await llm.complete({ system: SYSTEM, prompt, maxTokens: 8000, cacheSystem: true }, signal);
  const json = /\{[\s\S]*\}/.exec(res.text);
  if (!json) throw new CodingRefusedError("the change did not come back in a form we can read");
  let parsed: { path?: string; content?: string; summary?: string; refused?: string };
  try {
    parsed = JSON.parse(json[0]) as typeof parsed;
  } catch {
    throw new CodingRefusedError("the change did not come back in a form we can read");
  }
  if (parsed.refused) return null;
  if (!parsed.path || !parsed.content)
    throw new CodingRefusedError("the change came back without a file or without contents");

  const target = files.find((f) => f.path === parsed.path);
  if (!target) throw new CodingRefusedError(`it tried to change ${parsed.path}, which it was not given`);
  const problem = vetChange(target.source, parsed.content);
  if (problem) throw new CodingRefusedError(problem);

  return {
    path: target.path,
    content: parsed.content,
    summaryPlain: parsed.summary?.trim() || "Changed the component that draws this part of the page.",
  };
}
