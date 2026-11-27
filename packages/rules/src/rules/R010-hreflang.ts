// R010: no language versions or hreflang. Compares language claims ("30+ languages" in page text,
// or a "languages" fact) with html lang and hreflang tags. Pages without html lang are flagged too.
// Untested only when there is no live page to read.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";
import { isLive, primary } from "./R003-broken-links";

const CLAIM_RE = /(\d+)\s*\+?\s*languages\b/gi;

export const R010 = defineRule("R010", (ctx) => {
  const pages = ctx.crawl.pages.filter(isLive);
  if (pages.length === 0) return untested();

  let claimed = 0;
  const claimUrls: string[] = [];
  const claimTexts: string[] = [];
  for (const page of pages) {
    for (const m of primary(page).visibleText.matchAll(CLAIM_RE)) {
      const n = Number(m[1]);
      if (n > 1 && n < 500) {
        claimed = Math.max(claimed, n);
        if (!claimUrls.includes(page.url)) claimUrls.push(page.url);
        if (!claimTexts.includes(m[0])) claimTexts.push(m[0]);
      }
    }
  }
  const fact = ctx.facts.find((f) => f.key.toLowerCase() === "languages");
  const factCount = Array.isArray(fact?.value)
    ? fact.value.length
    : typeof fact?.value === "number"
      ? fact.value
      : 0;
  if (factCount > claimed) {
    claimed = factCount;
    claimTexts.push(`languages fact: ${factCount}`);
  }

  const hreflangLangs = new Set(
    pages.flatMap((p) =>
      [...p.raw.hreflang, ...(p.rendered?.hreflang ?? [])].map((h) => h.lang.toLowerCase()).filter(Boolean),
    ),
  );
  const findings: RuleFinding[] = [];
  if (claimed > 1 && hreflangLangs.size === 0) {
    findings.push({
      severity: "medium",
      titlePlain: `Your site says you work in ${claimed} languages, but it only exists in one language, so people searching in other languages do not find you.`,
      evidence: {
        urls: claimUrls.length ? claimUrls : [ctx.crawl.siteUrl],
        snippets: [{ label: "Language claim", text: claimTexts.join(", ") }],
        numbers: { claimedLanguages: claimed, hreflangCount: 0 },
        verified: true,
      },
    });
  }

  const noLang = pages.filter((p) => !p.raw.htmlLang && !p.rendered?.htmlLang).map((p) => p.url);
  if (noLang.length > 0) {
    findings.push({
      pageUrl: noLang.length === 1 ? noLang[0] : undefined,
      severity: "low",
      titlePlain: `${noLang.length} pages do not say which language they are written in, so search engines and screen readers have to guess.`,
      evidence: { urls: noLang, numbers: { pages: noLang.length }, verified: true },
    });
  }
  return outcome(findings);
});
