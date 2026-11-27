// Renderer, R001: bots must get the full page. For static sites whose script writes a literal block of HTML
// into an element (el.innerHTML = "..."), the literal goes straight into the HTML and the script stops
// writing it. Frameworks need SSR or prerendering (coding agent); locked builders use the edge layer.
import { NeedsCodingAgentError } from "../fix/types";
import type { Fixer } from "../fix/types";
import { fileForPath } from "../fix/repo";
import { draftFor, pathOf, repoContext } from "./common";

const ASSIGN_RE =
  /document\s*\.\s*(?:getElementById\(\s*(["'])([\w-]+)\1\s*\)|querySelector\(\s*(["'])#([\w-]+)\3\s*\))\s*\.\s*innerHTML\s*=\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.)*`)\s*;?/g;

/** Value of a JavaScript string literal (quotes included), or null when it is not a plain literal. */
export function jsStringValue(lit: string): string | null {
  const q = lit[0];
  if (!q || lit[lit.length - 1] !== q) return null;
  const body = lit.slice(1, -1);
  if (q === "`" && body.includes("${")) return null;
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/gs, (_, c: string) => {
    if (c.startsWith("u{")) return String.fromCodePoint(parseInt(c.slice(2, -1), 16));
    if (c.startsWith("u") && c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
    if (c.startsWith("x") && c.length === 3) return String.fromCharCode(parseInt(c.slice(1), 16));
    return ({ n: "\n", t: "\t", r: "\r", "0": "\0" } as Record<string, string>)[c] ?? c;
  });
}

/**
 * Moves literal innerHTML assignments into the page. Each assignment is replaced by a comment, so the
 * script stays in place but no longer rewrites the content people and bots now both get in the HTML.
 */
export function inlineScriptContent(html: string): { html: string; moved: string[] } {
  const elementRe = (id: string) =>
    new RegExp(`(<([a-z][\\w-]*)\\b[^>]*\\bid=["']${id}["'][^>]*>)([\\s\\S]*?)(</\\2>)`, "i");
  const inserts: { id: string; value: string }[] = [];
  let out = html.replace(
    /<script\b(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi,
    (whole, attrs: string, code: string) => {
      if (/type=["'](?!text\/javascript|module)[^"']*["']/i.test(attrs)) return whole;
      const next = code.replace(
        ASSIGN_RE,
        (
          stmt: string,
          _q1: string,
          id1: string | undefined,
          _q2: string,
          id2: string | undefined,
          lit: string,
        ) => {
          const id = id1 ?? id2!;
          const value = jsStringValue(lit);
          if (value === null || !elementRe(id).test(html) || inserts.some((x) => x.id === id)) return stmt;
          inserts.push({ id, value });
          return `/* #${id} content is now in the HTML, so bots and people get the same page */`;
        },
      );
      return next === code ? whole : whole.replace(code, () => next);
    },
  );
  for (const { id, value } of inserts)
    out = out.replace(
      elementRe(id),
      (_m, open: string, _tag: string, _inner: string, close: string) => `${open}${value}${close}`,
    );
  return { html: out, moved: inserts.map((x) => x.id) };
}

export const rendererPrerender: Fixer = async (i) => {
  const { files, kind } = await repoContext(i);
  if (kind !== "static") throw new NeedsCodingAgentError("SSR or prerender needs the coding agent");
  const path = pathOf(i.issue.pageUrl ?? i.issue.evidence.urls[0]);
  const file = fileForPath(kind, files, path);
  if (!file) throw new NeedsCodingAgentError(`No source file found for ${path}`);
  const src = (await i.repo.read(file)) ?? "";
  const { html, moved } = inlineScriptContent(src);
  if (!moved.length)
    throw new NeedsCodingAgentError(
      "The script builds this content in a way a template cannot copy; SSR or prerender needs the coding agent",
    );
  return draftFor(
    i,
    "Renderer",
    `Put the script built content of ${path === "/" ? "the home page" : path} into the HTML`,
    `Search and AI crawlers read the page before scripts run, so they saw an empty block. The same content now ships in the HTML (${moved.length} block${moved.length > 1 ? "s" : ""}), so bots and people get the same page.`,
    [{ path: file, content: html }],
  );
};
