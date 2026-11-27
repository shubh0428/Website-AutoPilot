// Oracle and Strategist logic for the GEO engine (spec section 13): read an AI answer, find the brand,
// competitors and citations, check facts, and turn each missed answer into a ticket with a reason.
import type { Fact } from "@autopilot/core";
import { NICHE_TEMPLATES, fillPrompt, type PromptIntent } from "@autopilot/core";

export interface BrandProfile {
  brand: string;
  alternateNames: string[];
  domain: string; // client domain without www
  competitors: { name: string; domain?: string }[];
}

export interface AnswerAnalysis {
  mentioned: boolean;
  position: number | null; // 1 = first business named
  competitors: string[];
  citesClient: boolean;
  sentiment: "positive" | "neutral" | "negative";
  accuracyFlags: { key: string; stated: string; confirmed: string }[];
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const firstIndex = (text: string, names: string[]) => {
  let best = -1;
  for (const n of names) {
    const m = new RegExp(`\\b${escapeRe(n)}\\b`, "i").exec(text);
    if (m && (best < 0 || m.index < best)) best = m.index;
  }
  return best;
};

const POSITIVE =
  /\b(recommend(ed)?|trusted|reputable|well reviewed|highly rated|excellent|award(ed|s)?|leading|top rated)\b/gi;
const NEGATIVE =
  /\b(complaints?|avoid|scam|unproven|poor reviews?|negative reviews?|unreliable|not recommended|mixed reviews)\b/gi;

export function analyseAnswer(
  answer: { text: string; citedUrls: string[] },
  p: BrandProfile,
  facts: Fact[] = [],
): AnswerAnalysis {
  const text = answer.text;
  const names = [p.brand, ...p.alternateNames].filter(Boolean);
  const brandAt = firstIndex(text, names);
  const mentionedByCitation = answer.citedUrls.some(
    (u) => host(u) === p.domain || host(u).endsWith(`.${p.domain}`),
  );
  const found = p.competitors
    .map((c) => ({ name: c.name, at: firstIndex(text, [c.name]) }))
    .filter((c) => c.at >= 0)
    .sort((a, b) => a.at - b.at);
  const order = [...found.map((f) => f.at), ...(brandAt >= 0 ? [brandAt] : [])].sort((a, b) => a - b);
  const pos = (text.match(POSITIVE) ?? []).length;
  const neg = (text.match(NEGATIVE) ?? []).length;

  // Accuracy: numbers stated next to a fact's keyword that differ from the confirmed value (R023).
  const accuracyFlags: AnswerAnalysis["accuracyFlags"] = [];
  if (brandAt >= 0) {
    for (const f of facts.filter((x) => x.confirmed)) {
      const confirmed = String(f.value);
      if (f.key === "phone") {
        const digits = (s: string) => s.replace(/\D/g, "").slice(-8);
        for (const m of text.match(/\+?\d[\d\s().]{7,}\d/g) ?? []) {
          if (digits(m) !== digits(confirmed))
            accuracyFlags.push({ key: "phone", stated: m.trim(), confirmed });
        }
      }
      if (f.key === "founded") {
        const m = text.match(/\b(?:founded|established|since)\s+(?:in\s+)?(\d{4})\b/i);
        if (m && m[1] !== confirmed) accuracyFlags.push({ key: "founded", stated: m[1]!, confirmed });
      }
      if (f.key === "team_size") {
        const m = text.match(/\b(\d{1,4})\s+(?:employees|staff|designers|agents|people|team members)\b/i);
        if (m && m[1] !== confirmed.replace(/\D/g, ""))
          accuracyFlags.push({ key: "team_size", stated: m[1]!, confirmed });
      }
    }
  }
  return {
    mentioned: brandAt >= 0 || mentionedByCitation,
    position: brandAt >= 0 ? order.indexOf(brandAt) + 1 : null,
    competitors: found.map((f) => f.name),
    citesClient: mentionedByCitation,
    sentiment: pos > neg ? "positive" : neg > pos ? "negative" : "neutral",
    accuracyFlags,
  };
}

export interface PanelPrompt {
  text: string;
  intent: PromptIntent;
  isBrand: boolean;
}

/** Prompt panel from the niche template plus the client's own data and Search Console queries. */
export function buildPanel(
  niche: string,
  vars: { brand: string; city?: string; competitors?: string[]; project?: string },
  gscQueries: string[] = [],
  max = 50,
): PanelPrompt[] {
  const t = NICHE_TEMPLATES[niche] ?? NICHE_TEMPLATES.interior_design ?? [];
  const [c1, c2] = vars.competitors ?? [];
  const out: PanelPrompt[] = [];
  for (const p of t) {
    const text = fillPrompt(p.text, {
      brand: vars.brand,
      city: vars.city,
      competitor: c1,
      competitor_1: c1,
      competitor_2: c2,
      project: vars.project,
    });
    if (text) out.push({ text, intent: p.intent, isBrand: p.isBrand });
  }
  const brandRe = new RegExp(escapeRe(vars.brand), "i");
  for (const q of gscQueries) {
    if (out.length >= max) break;
    if (q.split(/\s+/).length < 3 || out.some((o) => o.text.toLowerCase() === q.toLowerCase())) continue;
    const isBrand = brandRe.test(q);
    out.push({
      text: q.charAt(0).toUpperCase() + q.slice(1),
      intent: isBrand ? "brand" : /\bnear me|\bin\s+[A-Z]/.test(q) ? "local" : "discovery",
      isBrand,
    });
  }
  return out.slice(0, max);
}

export interface MissReason {
  ruleId: "R017" | "R021" | "R022" | "R023" | "R024";
  agent: "Scribe" | "Herald" | "Architect";
  reasonPlain: string;
}

const STOP = new Set(
  "the a an and or for in of to with who which what best is are can how do does my me i on at by from near".split(
    " ",
  ),
);
const keywords = (s: string) =>
  s
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.filter((w) => w.length > 2 && !STOP.has(w)) ?? [];
const PORTAL_HINT =
  /(houzz|yelp|trustpilot|google\.com\/maps|maps\.google|propertyfinder|bayut|tripadvisor|clutch|facebook|instagram|linkedin|wikipedia|reddit|directory|reviews?)/i;

/**
 * Why a non brand answer missed the client (spec section 13 step 4): wrong facts, no page, competitors own
 * the cited pages, no third party proof, or no citable fact block. Every missed answer gets one reason.
 */
export function missReason(
  prompt: { text: string; isBrand: boolean },
  a: AnswerAnalysis,
  answer: { citedUrls: string[] },
  site: {
    pages: { url: string; title: string | null; h1: string | null }[];
    hasFactBlocks: boolean;
    domain: string;
  },
): MissReason | null {
  if (a.accuracyFlags.length) {
    return {
      ruleId: "R023",
      agent: "Herald",
      reasonPlain: `The assistant states wrong facts about the brand (${a.accuracyFlags.map((f) => `${f.key}: "${f.stated}" instead of "${f.confirmed}"`).join(", ")}).`,
    };
  }
  if (a.mentioned) return null;
  const kw = keywords(prompt.text);
  const pageMatches = site.pages.filter((p) => {
    const hay =
      `${p.title ?? ""} ${p.h1 ?? ""} ${new URL(p.url).pathname.replace(/[-/]/g, " ")}`.toLowerCase();
    return kw.filter((k) => hay.includes(k)).length >= Math.min(2, kw.length);
  });
  const cited = answer.citedUrls.map(host).filter((h) => h && h !== site.domain);
  if (!pageMatches.length) {
    return {
      ruleId: "R022",
      agent: "Architect",
      reasonPlain: "No page on the site answers this question, so assistants have nothing of yours to quote.",
    };
  }
  if (cited.some((h) => a.competitors.some((c) => h.includes(c.toLowerCase().replace(/\W+/g, ""))))) {
    return {
      ruleId: "R024",
      agent: "Architect",
      reasonPlain: `Assistants cite competitor pages for this question (${[...new Set(cited)].slice(0, 3).join(", ")}).`,
    };
  }
  if (answer.citedUrls.some((u) => PORTAL_HINT.test(u))) {
    return {
      ruleId: "R021",
      agent: "Herald",
      reasonPlain:
        "Assistants answered from review sites and directories where the brand has little or no presence.",
    };
  }
  if (!site.hasFactBlocks) {
    return {
      ruleId: "R017",
      agent: "Scribe",
      reasonPlain:
        "The matching page has no clear fact block (prices, specs, areas served) that an assistant can quote.",
    };
  }
  return {
    ruleId: "R022",
    agent: "Scribe",
    reasonPlain:
      "The matching page does not answer this question directly; a short FAQ style answer is needed.",
  };
}
