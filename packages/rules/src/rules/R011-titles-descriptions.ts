// R011: titles and descriptions missing, duplicated or cut off. Reads the raw capture (what search
// engines get). Findings are grouped by the exact text so 10 pages sharing one broken description
// give one finding, not ten.
//
// Cut mid word heuristic (ESTIMATED, verified false), a description is cut when:
// - it ends with "..." or an ellipsis character, or
// - it ends with a lower case fragment of 3+ letters directly followed by "." and either
//   a) the fragment ends in a letter pattern that almost never closes an English word
//      (for example "ui" as in "distingui", "qu", "gu", "uu", "aa"), or
//   b) the fragment is not a word on the page but is the start of a longer word on the page, or
// - it is 150+ characters long and stops without closing punctuation.
import type { RuleFinding, Severity } from "@autopilot/core";
import { defineRule, outcome } from "./define";
import { isLive } from "./R003-broken-links";

const TITLE_RANGE = [30, 65] as const;
const DESCRIPTION_RANGE = [70, 160] as const;
const UNLIKELY_ENDING = /(?:[^aeo]ui|qu|gu|uu|aa|q)$/;

export function looksCut(description: string, pageText: string): boolean {
  const d = description.trim();
  if (/(?:\.\.\.|\u2026)$/.test(d)) return true;
  const m = d.match(/(?:^|[^\p{L}])(\p{L}{3,})\.$/u);
  if (!m) return d.length >= 150 && !/[.!?)"'\u201d]$/.test(d);
  const token = m[1]!;
  if (token !== token.toLowerCase()) return false;
  if (UNLIKELY_ENDING.test(token)) return true;
  const words = new Set(pageText.toLowerCase().match(/\p{L}+/gu) ?? []);
  if (words.has(token)) return false;
  for (const w of words) if (w.length > token.length && w.startsWith(token)) return true;
  return false;
}

interface Group {
  severity: Severity;
  verified: boolean;
  title: (n: number, value: string) => string;
}

const have = (n: number) => (n === 1 ? "1 page has" : `${n} pages have`);
const KINDS = {
  titleMissing: {
    severity: "high",
    verified: true,
    title: (n) => `${have(n)} no title, so search results show whatever text the search engine picks.`,
  },
  titleDuplicate: {
    severity: "medium",
    verified: true,
    title: (n) => `${n} pages share the same title, so searchers cannot tell them apart.`,
  },
  titleShort: {
    severity: "low",
    verified: true,
    title: (n, v) =>
      `${have(n)} a title that is too short (${v.length} characters) to tell searchers what the page offers.`,
  },
  titleLong: {
    severity: "low",
    verified: true,
    title: (n, v) =>
      `${have(n)} a title that is too long (${v.length} characters), so search results cut it off.`,
  },
  descMissing: {
    severity: "medium",
    verified: true,
    title: (n) => `${have(n)} no search result description, so search engines pick a random bit of text.`,
  },
  descDuplicate: {
    severity: "medium",
    verified: true,
    title: (n) => `${n} pages share the same search result description, so they look identical in search.`,
  },
  descShort: {
    severity: "low",
    verified: true,
    title: (n, v) =>
      `${have(n)} a search result description that is too short (${v.length} characters) to convince people to click.`,
  },
  descLong: {
    severity: "low",
    verified: true,
    title: (n, v) =>
      `${have(n)} a search result description that is too long (${v.length} characters), so search results cut it off.`,
  },
  descCut: {
    severity: "medium",
    verified: false,
    title: (n) =>
      `${have(n)} a search result description that stops in the middle of a word, so it looks broken to searchers.`,
  },
} satisfies Record<string, Group>;

export const R011 = defineRule("R011", (ctx) => {
  const groups = new Map<string, { kind: keyof typeof KINDS; value: string; urls: string[] }>();
  const add = (kind: keyof typeof KINDS, value: string, url: string) => {
    const key = `${kind}|${value}`;
    const g = groups.get(key) ?? { kind, value, urls: [] };
    if (!g.urls.includes(url)) g.urls.push(url);
    groups.set(key, g);
  };

  for (const page of ctx.crawl.pages.filter(isLive)) {
    const title = page.raw.title?.trim() ?? "";
    const desc = page.raw.metaDescription?.replace(/\s+/g, " ").trim() ?? "";
    if (!title) add("titleMissing", "", page.url);
    else {
      add("titleDuplicate", title, page.url);
      if (title.length < TITLE_RANGE[0]) add("titleShort", title, page.url);
      if (title.length > TITLE_RANGE[1]) add("titleLong", title, page.url);
    }
    if (!desc) add("descMissing", "", page.url);
    else {
      add("descDuplicate", desc, page.url);
      if (desc.length < DESCRIPTION_RANGE[0]) add("descShort", desc, page.url);
      if (desc.length > DESCRIPTION_RANGE[1]) add("descLong", desc, page.url);
      const text = `${page.raw.title ?? ""} ${page.raw.visibleText} ${page.rendered?.visibleText ?? ""}`;
      if (looksCut(desc, text)) add("descCut", desc, page.url);
    }
  }

  const findings: RuleFinding[] = [];
  for (const g of groups.values()) {
    if ((g.kind === "titleDuplicate" || g.kind === "descDuplicate") && g.urls.length < 2) continue;
    const kind: Group = KINDS[g.kind];
    findings.push({
      pageUrl: g.urls.length === 1 ? g.urls[0] : undefined,
      severity: kind.severity,
      titlePlain: kind.title(g.urls.length, g.value),
      evidence: {
        urls: g.urls,
        snippets: g.value
          ? [{ label: g.kind.startsWith("title") ? "Title" : "Description", text: g.value }]
          : undefined,
        numbers: { pages: g.urls.length, ...(g.value ? { characters: g.value.length } : {}) },
        verified: kind.verified,
      },
    });
  }
  return outcome(findings);
});
