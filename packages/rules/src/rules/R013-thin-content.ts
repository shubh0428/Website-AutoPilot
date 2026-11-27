// R013: thin, duplicate or stale content.
// - Thin: under 300 words on pages that are not legal or contact pages (ESTIMATED).
// - Near duplicates: Jaccard similarity of 5 word shingles above 0.9 (ESTIMATED).
// - Stale: JSON-LD dateModified (or datePublished) older than 12 months before the crawl.
import type { CrawlPage, RuleFinding } from "@autopilot/core";
import { defineRule, outcome } from "./define";
import { isLive, primary } from "./R003-broken-links";

const THIN_WORDS = 300;
const DUPLICATE_MIN_WORDS = 50;
const SIMILARITY = 0.9;
const STALE_MS = 365 * 24 * 3600 * 1000;
const EXEMPT_PATH_RE = /(privacy|terms|cookie|legal|disclaimer|imprint|impressum|gdpr|refund|contact)/i;

function shingles(text: string): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const out = new Set<string>();
  for (let i = 0; i + 5 <= words.length; i++) out.add(words.slice(i, i + 5).join(" "));
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let inter = 0;
  for (const s of a) if (b.has(s)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

function lastUpdated(page: CrawlPage): string | null {
  let best: string | null = null;
  for (const entry of [...page.raw.jsonld, ...(page.rendered?.jsonld ?? [])]) {
    if (!entry || typeof entry !== "object") continue;
    const o = entry as Record<string, unknown>;
    const d = o.dateModified ?? o.datePublished;
    if (typeof d === "string" && !Number.isNaN(Date.parse(d)) && (!best || Date.parse(d) > Date.parse(best)))
      best = d;
  }
  return best;
}

export const R013 = defineRule("R013", (ctx) => {
  const pages = ctx.crawl.pages.filter(isLive);
  const findings: RuleFinding[] = [];

  const thin = pages.filter(
    (p) => p.pageType !== "legal" && !EXEMPT_PATH_RE.test(p.path) && primary(p).wordCount < THIN_WORDS,
  );
  if (thin.length > 0) {
    findings.push({
      pageUrl: thin.length === 1 ? thin[0]!.url : undefined,
      severity: thin.length * 2 >= pages.length ? "medium" : "low",
      titlePlain: `${thin.length === 1 ? "1 page has" : `${thin.length} pages have`} very little text (under ${THIN_WORDS} words), so they rarely rank or get quoted by AI tools.`,
      evidence: {
        urls: thin.map((p) => p.url),
        snippets: thin.slice(0, 10).map((p) => ({ label: p.url, text: `${primary(p).wordCount} words` })),
        numbers: { pages: thin.length, minWords: Math.min(...thin.map((p) => primary(p).wordCount)) },
        verified: false,
      },
    });
  }

  // Near duplicates: union find over pairs above the similarity threshold.
  const candidates = pages.filter((p) => primary(p).wordCount >= DUPLICATE_MIN_WORDS);
  const sets = candidates.map((p) => shingles(primary(p).visibleText));
  const parent = candidates.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const pairs: { i: number; sim: number }[] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const sim = jaccard(sets[i]!, sets[j]!);
      if (sim > SIMILARITY) {
        parent[root(j)] = root(i);
        pairs.push({ i, sim });
      }
    }
  }
  const clusters = new Map<number, { urls: string[]; minSim: number }>();
  candidates.forEach((p, i) => {
    const c = clusters.get(root(i)) ?? { urls: [], minSim: 1 };
    c.urls.push(p.url);
    clusters.set(root(i), c);
  });
  for (const { i, sim } of pairs) {
    const c = clusters.get(root(i))!;
    c.minSim = Math.min(c.minSim, sim);
  }
  for (const { urls, minSim } of clusters.values()) {
    if (urls.length < 2) continue;
    findings.push({
      severity: "medium",
      titlePlain: `${urls.length} pages have almost the same text, so search engines may show only one of them.`,
      evidence: {
        urls,
        numbers: { pages: urls.length, similarityPercent: Math.round(minSim * 100) },
        verified: false,
      },
    });
  }

  const now = Date.parse(ctx.crawl.finishedAt) || Date.now();
  for (const page of pages) {
    const updated = lastUpdated(page);
    if (!updated || now - Date.parse(updated) <= STALE_MS) continue;
    findings.push({
      pageUrl: page.url,
      severity: "low",
      titlePlain: "This page has not been updated for more than a year, so it may show old information.",
      evidence: {
        urls: [page.url],
        snippets: [{ label: "Last updated", text: updated }],
        numbers: { monthsOld: Math.floor((now - Date.parse(updated)) / (30 * 24 * 3600 * 1000)) },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
