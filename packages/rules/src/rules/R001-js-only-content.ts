// R001: content only appears after JavaScript runs.
// Raw fetch per bot UA vs rendered capture: flag when the raw view has under 40% of the rendered
// words, or when the rendered H1, prices or card names are absent from the raw view.
import type { PageCapture, RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";
import { looksNotFound } from "./R003-broken-links";

const MIN_RATIO = 0.4;
const PRICE_RE =
  /(?:\b(?:AED|USD|EUR|GBP|SAR|QAR|INR)\s?|[$€£])\d[\d,.]*|\d[\d,.]*\s?(?:AED|USD|EUR|GBP|SAR|QAR|INR)\b/gi;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
const excerpt = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

export const R001 = defineRule("R001", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => p.rendered);
  if (pages.length === 0) return untested();

  const findings: RuleFinding[] = [];
  for (const page of pages) {
    const rendered = page.rendered!;
    if (page.status < 200 || page.status >= 300 || looksNotFound(page)) continue;
    const raws = Object.values(page.bots ?? {}).filter((c): c is PageCapture => Boolean(c));
    if (raws.length === 0) raws.push(page.raw);
    const worst = raws.reduce((a, b) => (b.wordCount < a.wordCount ? b : a));

    const ratio = rendered.wordCount === 0 ? 1 : worst.wordCount / rendered.wordCount;
    const rawText = norm(worst.visibleText);
    const absent = (s: string) => !rawText.includes(norm(s));
    const h1s = uniq(rendered.h1.map((h) => h.trim()));
    const prices = uniq((rendered.visibleText.match(PRICE_RE) ?? []).map((p) => p.trim())).slice(0, 5);
    const names = uniq(
      rendered.headings.filter((h) => h.level === 3 && h.text.length <= 80).map((h) => h.text),
    ).slice(0, 10);
    const missingNames = names.filter(absent);
    // Card names only count when at least half of a list of 2+ is missing, so one stray heading is not enough.
    const missing = [
      ...h1s.filter(absent),
      ...prices.filter(absent),
      ...(names.length >= 2 && missingNames.length * 2 >= names.length ? missingNames : []),
    ];

    const thin = ratio < MIN_RATIO;
    if (!thin && missing.length === 0) continue;
    const isHome = page.pageType === "home" || page.path === "/";
    const percent = Math.round(ratio * 100);
    findings.push({
      pageUrl: page.url,
      severity: thin ? (isHome ? "critical" : "high") : "medium",
      titlePlain: thin
        ? `Search engines and AI assistants see only ${percent}% of the text on this page, because the rest only loads in the browser.`
        : "Search engines and AI assistants cannot see key details on this page, such as the main heading, prices or names, because they only load in the browser.",
      evidence: {
        urls: [page.url],
        snippets: [
          {
            label: `What ${worst.ua === "human" ? "our crawler" : worst.ua} sees`,
            text: excerpt(worst.visibleText),
          },
          { label: "What people see", text: excerpt(rendered.visibleText) },
          ...(missing.length ? [{ label: "Missing for bots", text: missing.slice(0, 8).join(", ") }] : []),
        ],
        numbers: {
          rawWords: worst.wordCount,
          renderedWords: rendered.wordCount,
          ratio: Math.round(ratio * 1000) / 1000,
        },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
