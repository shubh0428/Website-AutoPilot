// Judge (spec sections 6 and 10, step 6): compares the preview with production before anything goes live.
// Pure: the worker fetches pages, measures speed and takes screenshots, then calls judge().
import type { CrawlPage, Fact, RuleContext } from "@autopilot/core";
import { hasDashes } from "@autopilot/core";
import { isAllowed, parseRobots, ruleById, runRules } from "@autopilot/rules";
import { makeCrawl, makeSite, EMPTY_STACK } from "@autopilot/rules/testing";

export interface JudgeCheck {
  name: string;
  before: string | number | null;
  after: string | number | null;
  passed: boolean;
  detailPlain: string;
}

export interface JudgeReport {
  passed: boolean;
  checks: JudgeCheck[];
  summaryPlain: string;
}

export interface JudgeInput {
  siteUrl: string;
  /** Changed pages as served by production and by the preview (raw fetch as Googlebot, plus the render). */
  pairs: { path: string; before: CrawlPage | null; after: CrawlPage }[];
  robots?: { before: string | null; after: string | null };
  speed?: {
    beforeLcpMs: number | null;
    afterLcpMs: number | null;
    beforePerf?: number | null;
    afterPerf?: number | null;
  };
  visualDiff?: { ratio: number; expectedVisualChange: boolean };
  facts?: Fact[];
  bannedClaims?: string[];
  addedCopy?: string[]; // text the fix wrote (titles, descriptions, alt text)
}

const JUDGED_RULES = ["R001", "R009", "R011", "R012", "R014", "R015", "R016", "R019", "R025"];

const botWords = (p: CrawlPage | null) => (p ? (p.bots?.googlebot ?? p.raw).wordCount : null);
const hostOfUrl = (u: string): string | null => {
  try {
    return new URL(u).hostname;
  } catch {
    return null;
  }
};
// Vercel stamps x-robots-tag: noindex on every preview deployment, so that header says nothing about
// the change being tested. On a preview only the page's own robots tag is read; on a real address both
// are read, because there the header is the site's own choice.
const noindex = (p: CrawlPage | null, isPreview = false) =>
  /noindex/i.test(p?.raw.metaRobots ?? "") ||
  (!isPreview && /noindex/i.test(p?.raw.headers["x-robots-tag"] ?? ""));

/**
 * Puts a preview page back under the site's own address before the problem library reads it.
 *
 * A preview is served from a throwaway Vercel address while its canonical correctly points at the
 * real site. Read literally that is "this page says the real version is on another website", which
 * is exactly what a canonical is for, and the library marked it serious on every preview. The count
 * went from nothing to one on every change, so no fix could pass this check on any site: that is
 * seventeen fixes stopped by the address they were tested at rather than by anything in them.
 */
function atSiteAddress(siteUrl: string, pages: CrawlPage[]): CrawlPage[] {
  const site = (() => {
    try {
      return new URL(siteUrl).origin;
    } catch {
      return null;
    }
  })();
  if (!site) return pages;
  return pages.map((p) => {
    const host = hostOfUrl(p.url);
    if (!host || !/(^|\.)vercel\.app$/i.test(host)) return p;
    try {
      const url = new URL(p.url);
      return { ...p, url: `${site}${url.pathname}${url.search}` };
    } catch {
      return p;
    }
  });
}

async function seriousFindings(siteUrl: string, pages: CrawlPage[], facts: Fact[]): Promise<number> {
  const ctx: RuleContext = {
    site: makeSite(siteUrl),
    stack: EMPTY_STACK,
    crawl: makeCrawl(siteUrl, atSiteAddress(siteUrl, pages)),
    facts,
  };
  const rules = JUDGED_RULES.map((id) => ruleById(id)).filter((r) => r !== undefined);
  const results = await runRules(rules, ctx);
  return results.flatMap((r) => r.findings).filter((f) => f.severity === "critical" || f.severity === "high")
    .length;
}

export async function judge(input: JudgeInput): Promise<JudgeReport> {
  const checks: JudgeCheck[] = [];
  const add = (c: JudgeCheck) => checks.push(c);

  for (const { path, before, after } of input.pairs) {
    // The "after" page is fetched from the preview deployment; the "before" page is the real site.
    const afterIsPreview = /(^|\.)vercel\.app$/i.test(hostOfUrl(after.url) ?? "");
    add({
      name: `Page answers on preview: ${path}`,
      before: before?.status ?? null,
      after: after.status,
      passed: after.status < 400,
      detailPlain:
        after.status < 400
          ? "The page loads on the preview."
          : `The page answers ${after.status} on the preview.`,
    });
    add({
      name: `Still indexable: ${path}`,
      before: noindex(before) ? "noindex" : "indexable",
      after: noindex(after, afterIsPreview) ? "noindex" : "indexable",
      passed: !noindex(after, afterIsPreview) || noindex(before),
      detailPlain:
        noindex(after, afterIsPreview) && !noindex(before)
          ? "The change would hide this page from Google (noindex)."
          : "Google can still index the page.",
    });
    const bw = botWords(before);
    const aw = botWords(after);
    add({
      name: `Bot readable words: ${path}`,
      before: bw,
      after: aw,
      passed: bw === null || aw === null || aw >= bw * 0.9,
      detailPlain:
        bw !== null && aw !== null && aw < bw * 0.9
          ? `Googlebot would read ${bw - aw} fewer words.`
          : "Bots read at least as much as before.",
    });
    const h1b = (before?.rendered ?? before?.raw)?.h1.length ?? null;
    const h1a = (after.rendered ?? after.raw).h1.length;
    add({
      name: `One main heading: ${path}`,
      before: h1b,
      after: h1a,
      passed: !(h1b === 1 && h1a !== 1),
      detailPlain:
        h1b === 1 && h1a !== 1
          ? "The change removed or duplicated the main heading."
          : "Heading structure is fine.",
    });
    add({
      name: `Canonical kept: ${path}`,
      before: before?.raw.canonical ?? null,
      after: after.raw.canonical,
      passed: !(before?.raw.canonical && !after.raw.canonical),
      detailPlain:
        before?.raw.canonical && !after.raw.canonical
          ? "The canonical tag was removed."
          : "Canonical tag is in place.",
    });
  }

  const beforePages = input.pairs.flatMap((p) => (p.before ? [p.before] : []));
  const afterPages = input.pairs.map((p) => p.after);
  const sb = beforePages.length ? await seriousFindings(input.siteUrl, beforePages, input.facts ?? []) : 0;
  const sa = await seriousFindings(input.siteUrl, afterPages, input.facts ?? []);
  add({
    name: "No new serious problems",
    before: sb,
    after: sa,
    passed: sa <= sb,
    detailPlain:
      sa > sb
        ? `The preview has ${sa - sb} more serious problem${sa - sb === 1 ? "" : "s"} from the problem library.`
        : "The problem library finds nothing new.",
  });

  if (input.robots?.after !== undefined && input.robots.after !== null) {
    const robots = parseRobots(input.robots.after);
    const blocked = ["Googlebot", "Bingbot", "GPTBot", "OAI-SearchBot", "ClaudeBot", "PerplexityBot"].filter(
      (b) => !isAllowed(robots, b, "/"),
    );
    add({
      name: "Crawlers can reach the home page",
      before: null,
      after: blocked.length ? blocked.join(", ") : "all allowed",
      passed: blocked.length === 0,
      detailPlain: blocked.length
        ? `robots.txt would block ${blocked.join(", ")} from the whole site.`
        : "Search and AI crawlers can read the site.",
    });
  }

  if (input.speed && input.speed.beforeLcpMs !== null && input.speed.afterLcpMs !== null) {
    const { beforeLcpMs: b, afterLcpMs: a } = input.speed;
    const worse = a > b * 1.2 && a - b > 300;
    add({
      name: "Largest content paint (ESTIMATED, lab)",
      before: b,
      after: a,
      passed: !worse,
      detailPlain: worse
        ? `The page paints its main content ${Math.round(a - b)} ms later.`
        : "Speed is not worse.",
    });
  }

  if (input.visualDiff && !input.visualDiff.expectedVisualChange) {
    const r = input.visualDiff.ratio;
    add({
      name: "Visual comparison with production",
      before: 0,
      after: Math.round(r * 1000) / 10,
      passed: r < 0.15,
      detailPlain:
        r < 0.15
          ? "The page looks the same."
          : `${Math.round(r * 100)}% of the page looks different, but this fix should not change the look.`,
    });
  }

  const copy = (input.addedCopy ?? []).join("\n");
  if (copy) {
    const banned = (input.bannedClaims ?? []).filter(
      (c) => c && copy.toLowerCase().includes(c.toLowerCase()),
    );
    add({
      name: "Brand guard",
      before: null,
      after: banned.length ? banned.join(", ") : "clean",
      passed: banned.length === 0 && !hasDashes(copy),
      detailPlain: banned.length
        ? `The new copy uses claims the brand avoids: ${banned.join(", ")}.`
        : hasDashes(copy)
          ? "The new copy uses dashes."
          : "The new copy follows the brand rules.",
    });
  }

  const failed = checks.filter((c) => !c.passed);
  return {
    passed: failed.length === 0,
    checks,
    summaryPlain: failed.length
      ? `Judge stopped this change: ${failed.map((f) => f.detailPlain).join(" ")}`
      : `Judge passed ${checks.length} checks on the preview.`,
  };
}
