// The 7 client scores (spec section 16) and the Strategist priority score (section 22).
import type { RuleResult, Severity, Tier } from "./types";

export type ScoreKey =
  | "bot_readability"
  | "site_health"
  | "ai_sov"
  | "citation_share"
  | "fact_conflicts"
  | "lcp_ms"
  | "avg_position"
  | "click_rate";

export interface ScoreMeta {
  key: ScoreKey;
  label: string;
  plain: string;
  unit: "percent" | "count" | "ms" | "position";
  higherIsBetter: boolean;
}

export const SCORES: readonly ScoreMeta[] = [
  {
    key: "bot_readability",
    label: "Bot Readability",
    plain: "How much of the page Google and AI can actually read",
    unit: "percent",
    higherIsBetter: true,
  },
  {
    key: "site_health",
    label: "Site Health",
    plain: "Share of problem library checks passed",
    unit: "percent",
    higherIsBetter: true,
  },
  {
    key: "ai_sov",
    label: "AI Share of Voice",
    plain: "How often AI names the brand on questions that do not mention it",
    unit: "percent",
    higherIsBetter: true,
  },
  {
    key: "citation_share",
    label: "Citation Share",
    plain: "How often AI links to the brand's own pages",
    unit: "percent",
    higherIsBetter: true,
  },
  {
    key: "fact_conflicts",
    label: "Fact Consistency",
    plain: "Contradictions found across the site and the web",
    unit: "count",
    higherIsBetter: false,
  },
  {
    key: "lcp_ms",
    label: "Speed",
    plain: "Largest content paint on the home page (good is under 2.5 s)",
    unit: "ms",
    higherIsBetter: false,
  },
  {
    key: "avg_position",
    label: "Search Rankings",
    plain: "Average Google position for the buyer searches that matter",
    unit: "position",
    higherIsBetter: false,
  },
  {
    key: "click_rate",
    label: "Click Rate",
    plain: "How often people click after seeing you in search results",
    unit: "percent",
    higherIsBetter: true,
  },
] as const;

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Mean over key pages of raw visible words / rendered visible words, capped at 100%. Returns 0 to 100. */
export function botReadability(pages: { rawWords: number; renderedWords: number }[]): number | null {
  const usable = pages.filter((p) => p.renderedWords > 0);
  if (usable.length === 0) return null;
  const mean = usable.reduce((s, p) => s + clamp01(p.rawWords / p.renderedWords), 0) / usable.length;
  return Math.round(mean * 1000) / 10;
}

/** Passed rules / tested rules, 0 to 100. */
export function siteHealth(results: Pick<RuleResult, "passed" | "tested">[]): {
  score: number | null;
  passed: number;
  tested: number;
} {
  const tested = results.filter((r) => r.tested);
  const passed = tested.filter((r) => r.passed).length;
  return {
    score: tested.length ? Math.round((passed / tested.length) * 1000) / 10 : null,
    passed,
    tested: tested.length,
  };
}

/** Mentions / answers on non brand prompts, 0 to 100. */
export function aiShareOfVoice(answers: { isBrand: boolean; mentioned: boolean }[]): number | null {
  const nonBrand = answers.filter((a) => !a.isBrand);
  if (!nonBrand.length) return null;
  return Math.round((nonBrand.filter((a) => a.mentioned).length / nonBrand.length) * 1000) / 10;
}

function hostOf(u: string): string | null {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Answers citing a client URL / answers with citations, 0 to 100. */
export function citationShare(answers: { citedUrls: string[] }[], clientDomain: string): number | null {
  const domain = clientDomain.replace(/^www\./, "").toLowerCase();
  const withCitations = answers.filter((a) => a.citedUrls.length > 0);
  if (!withCitations.length) return null;
  const citing = withCitations.filter((a) =>
    a.citedUrls.some((u) => {
      const h = hostOf(u);
      return h === domain || (h?.endsWith(`.${domain}`) ?? false);
    }),
  );
  return Math.round((citing.length / withCitations.length) * 1000) / 10;
}

export function lcpRating(lcpMs: number): "good" | "needs_improvement" | "poor" {
  if (lcpMs <= 2500) return "good";
  if (lcpMs <= 4000) return "needs_improvement";
  return "poor";
}

export const SEVERITY_IMPACT: Record<Severity, number> = { critical: 5, high: 4, medium: 3, low: 2 };
const TIER_ORDER: Record<Tier, number> = { green: 0, amber: 1, red: 2 };

export interface PriorityInput {
  impact: number; // 1 to 5
  confidence: number; // 0 to 1
  effort: number; // 1 to 5
  tier: Tier;
}

/** impact x confidence / effort (spec section 22). */
export function priorityScore(p: PriorityInput): number {
  const impact = Math.max(1, Math.min(5, p.impact));
  const effort = Math.max(1, Math.min(5, p.effort));
  return (impact * clamp01(p.confidence)) / effort;
}

/** Sort comparator: higher score first, ties broken by tier (green first). */
export function comparePriority(a: PriorityInput, b: PriorityInput): number {
  const d = priorityScore(b) - priorityScore(a);
  if (Math.abs(d) > 1e-9) return d;
  return TIER_ORDER[a.tier] - TIER_ORDER[b.tier];
}
