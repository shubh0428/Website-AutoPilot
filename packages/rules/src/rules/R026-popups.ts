// R026: an overlay covers more than 30% of the screen within 10 seconds of load.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

export const R026 = defineRule("R026", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => Array.isArray(p.rendered?.overlays));
  if (pages.length === 0) return untested();
  const findings: RuleFinding[] = [];
  for (const page of pages) {
    for (const o of page.rendered!.overlays!) {
      if (o.coverage <= 0.3 || o.appearedAfterMs > 10_000) continue;
      const pct = Math.round(o.coverage * 100);
      const secs = Math.round(o.appearedAfterMs / 100) / 10;
      findings.push({
        pageUrl: page.url,
        severity: o.coverage >= 0.6 ? "high" : "medium",
        titlePlain: `A popup covers ${pct}% of the screen ${secs} seconds after the page opens`,
        evidence: {
          urls: [page.url],
          screenshots: page.rendered!.screenshotPath ? [page.rendered!.screenshotPath] : undefined,
          snippets: [{ label: "Popup element", text: o.selector }],
          numbers: { coveragePercent: pct, appearedAfterMs: o.appearedAfterMs },
          verified: true,
        },
      });
    }
  }
  return outcome(findings);
});
