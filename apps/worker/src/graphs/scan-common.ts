// Shared pieces of the free scan and full scan graphs: rule lookup, issue list, scores, bot view, stack.
import type {
  BotKey,
  BotViewRow,
  CrawlResult,
  Rule,
  RuleResult,
  ScanIssue,
  Severity,
  SiteStack,
} from "@autopilot/core";
import { botReadability } from "@autopilot/core";
import { detectStack, ruleById } from "@autopilot/rules";
import { log } from "../runtime/log";

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const TIER_ORDER = { green: 0, amber: 1, red: 2 } as const;

/** Rule modules for the ids; ids without a module yet are skipped and logged. */
export function rulesFor(ids: readonly string[]): { rules: Rule[]; missing: string[] } {
  const rules: Rule[] = [];
  const missing: string[] = [];
  for (const id of ids) {
    const rule = ruleById(id);
    if (rule) rules.push(rule);
    else missing.push(id);
  }
  if (missing.length) log.warn("rules missing, skipped", { missing });
  return { rules, missing };
}

/** Every finding as a ScanIssue, most severe first, then green before amber before red. */
export function scanIssues(results: RuleResult[], rules: readonly Rule[]): ScanIssue[] {
  const byId = new Map(rules.map((r) => [r.id, r]));
  const issues: ScanIssue[] = [];
  for (const res of results) {
    const rule = byId.get(res.ruleId);
    if (!rule) continue;
    for (const f of res.findings) {
      issues.push({
        ruleId: rule.id,
        family: rule.family,
        name: rule.name,
        severity: f.severity,
        tier: rule.defaultTier,
        titlePlain: f.titlePlain,
        costPlain: rule.costPlain,
        pageUrl: f.pageUrl,
        evidence: f.evidence,
      });
    }
  }
  return issues.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || TIER_ORDER[a.tier] - TIER_ORDER[b.tier],
  );
}

/** Words per bot on each key page next to the words a person sees after JavaScript runs. */
export function botView(crawl: CrawlResult, keyPages: string[], bots: BotKey[]): BotViewRow[] {
  const rows: BotViewRow[] = [];
  for (const url of keyPages) {
    const page = crawl.pages.find((p) => p.url === url);
    if (!page) continue;
    rows.push({
      url,
      humanWords: page.rendered?.wordCount ?? page.raw.wordCount,
      bots: bots.flatMap((ua) => {
        const cap = page.bots?.[ua];
        return cap ? [{ ua, words: cap.wordCount }] : [];
      }),
    });
  }
  return rows;
}

/** Bot Readability (ESTIMATED): the worst bot's raw words against the rendered words, over rendered key pages. */
export function botReadabilityScore(crawl: CrawlResult, keyPages: string[], bots: BotKey[]): number | null {
  const pages = crawl.pages.filter((p) => keyPages.includes(p.url) && p.rendered);
  return botReadability(
    pages.map((p) => {
      const words = bots.flatMap((ua) => (p.bots?.[ua] ? [p.bots[ua].wordCount] : []));
      return {
        rawWords: words.length ? Math.min(...words) : p.raw.wordCount,
        renderedWords: p.rendered!.wordCount,
      };
    }),
  );
}

export function stackOf(
  crawl: CrawlResult,
  networkHosts: string[],
): SiteStack & { evidence: Record<string, string> } {
  const home = crawl.pages[0];
  return detectStack({
    headers: home?.raw.headers ?? {},
    html: home?.rendered?.html ?? home?.raw.html ?? "",
    networkHosts,
  });
}

/** Runs fn over items with at most `limit` in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]!);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
