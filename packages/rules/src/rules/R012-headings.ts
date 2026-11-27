// R012: no H1 or broken heading order. Uses the rendered page (fallback raw): H1 count must be 1,
// and heading levels must not skip (H2 straight to H4).
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome } from "./define";
import { isLive, primary } from "./R003-broken-links";

export const R012 = defineRule("R012", (ctx) => {
  const findings: RuleFinding[] = [];
  for (const page of ctx.crawl.pages.filter(isLive)) {
    const cap = primary(page);
    const h1Count = cap.headings.filter((h) => h.level === 1).length;
    const isHome = page.pageType === "home" || page.path === "/";
    if (h1Count === 0) {
      findings.push({
        pageUrl: page.url,
        severity: isHome ? "high" : "medium",
        titlePlain:
          "This page has no main heading, so search engines and AI tools have to guess what it is about.",
        evidence: { urls: [page.url], numbers: { h1Count }, verified: true },
      });
    } else if (h1Count > 1) {
      findings.push({
        pageUrl: page.url,
        severity: "low",
        titlePlain: `This page has ${h1Count} main headings, which blurs what the page is about.`,
        evidence: {
          urls: [page.url],
          snippets: [{ label: "Main headings", text: cap.h1.join(" | ") }],
          numbers: { h1Count },
          verified: true,
        },
      });
    }

    let prev = 1;
    let prevText = "";
    for (const h of cap.headings) {
      if (h.level > prev + 1) {
        findings.push({
          pageUrl: page.url,
          severity: "low",
          titlePlain:
            "The headings on this page skip a level, which confuses screen readers and search engines.",
          evidence: {
            urls: [page.url],
            snippets: [
              {
                label: "Skipped level",
                text: `H${prev}${prevText ? ` "${prevText}"` : ""} then H${h.level} "${h.text}"`,
              },
            ],
            numbers: { from: prev, to: h.level },
            verified: true,
          },
        });
        break;
      }
      prev = h.level;
      prevText = h.text;
    }
  }
  return outcome(findings);
});
