// R017: key facts (prices, sizes, dates, specs) are not in a table or definition list in the raw HTML.
import * as cheerio from "cheerio";
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

/** Fact like content: money amounts, sizes, handover quarters, dates and simple specs. */
const FACT_RES: RegExp[] = [
  /\b(?:AED|USD|EUR|GBP|SAR|QAR|INR|DKK|SEK)\s?\d[\d,.]*(?:\s?(?:k|m|million|bn|billion))?\b/gi,
  /[$€£]\s?\d[\d,.]*(?:\s?(?:k|m|million|bn|billion))?\b/gi,
  /\b\d[\d,.]*\s?(?:AED|USD|EUR|GBP|SAR|QAR|INR|DKK|SEK)\b/gi,
  /\b\d[\d,.]*\s?(?:sq\.?\s?ft|sqft|sq\.?\s?m|sqm|m2|m²|square (?:feet|metres|meters)|bedrooms?|beds?|bathrooms?|kg|kwh|mah|gb|tb|inch(?:es)?)\b/gi,
  /\bQ[1-4]\s?20\d{2}\b/gi,
  /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+(?:\d{1,2},?\s+)?20\d{2}\b/gi,
  /\b20\d{2}-\d{2}-\d{2}\b/g,
];

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s,]+/g, " ")
    .trim();

export function factsIn(text: string): string[] {
  const out = new Set<string>();
  for (const re of FACT_RES) for (const m of text.matchAll(re)) out.add(m[0].trim());
  return [...out];
}

function tableText(html: string): string {
  const $ = cheerio.load(html);
  return norm($("table, dl").text());
}

export const R017 = defineRule("R017", (ctx) => {
  const findings: RuleFinding[] = [];
  let sawFacts = false;
  for (const page of ctx.crawl.pages) {
    if (page.status >= 400) continue;
    const shown = page.rendered ?? page.raw;
    const facts = factsIn(shown.visibleText);
    if (facts.length === 0) continue;
    sawFacts = true;
    const rawText = norm(page.raw.visibleText);
    const inRaw = facts.filter((f) => rawText.includes(norm(f)));
    if (inRaw.length === 0) {
      findings.push({
        pageUrl: page.url,
        severity: "high",
        titlePlain: `Key facts like prices and dates only appear after JavaScript runs, so AI tools cannot quote them`,
        evidence: {
          urls: [page.url],
          snippets: facts
            .slice(0, 5)
            .map((f) => ({ label: "Fact missing from the HTML bots read", text: f })),
          numbers: { factsSeen: facts.length, factsInRawHtml: 0 },
          verified: true,
        },
      });
      continue;
    }
    const blocks = tableText(page.raw.html);
    const loose = inRaw.filter((f) => !blocks.includes(norm(f)));
    if (loose.length > 0) {
      findings.push({
        pageUrl: page.url,
        severity: "medium",
        titlePlain: `Key facts like prices and dates are not in a table AI tools can easily quote`,
        evidence: {
          urls: [page.url],
          snippets: loose.slice(0, 5).map((f) => ({ label: "Fact outside a table or list", text: f })),
          numbers: { factsSeen: facts.length, factsOutsideTables: loose.length },
          verified: true,
        },
      });
    }
  }
  if (!sawFacts) return untested();
  return outcome(findings);
});
