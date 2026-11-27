// R030: poor Core Web Vitals from Lighthouse lab data. Lab numbers are estimates, so evidence is not verified.
import type { RuleFinding, Severity } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

export const R030 = defineRule("R030", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => p.rendered?.lighthouse);
  if (pages.length === 0) return untested();
  const findings: RuleFinding[] = [];
  for (const page of pages) {
    const lh = page.rendered!.lighthouse!;
    const push = (severity: Severity, titlePlain: string, numbers: Record<string, number>) =>
      findings.push({
        pageUrl: page.url,
        severity,
        titlePlain,
        evidence: { urls: [page.url], numbers, verified: false },
      });
    if (lh.lcpMs !== undefined && lh.lcpMs > 2500) {
      push(
        lh.lcpMs > 4000 ? "high" : "medium",
        `The main content takes about ${(lh.lcpMs / 1000).toFixed(1)} seconds to appear (target under 2.5 seconds)`,
        { lcpMs: lh.lcpMs },
      );
    }
    if (lh.cls !== undefined && lh.cls > 0.1) {
      push(
        lh.cls > 0.25 ? "high" : "medium",
        `The page jumps around while it loads (layout shift ${lh.cls}, target under 0.1)`,
        {
          cls: lh.cls,
        },
      );
    }
    if (lh.inpMs !== undefined && lh.inpMs > 200) {
      push(
        lh.inpMs > 500 ? "high" : "medium",
        `The page reacts slowly to taps and clicks (about ${Math.round(lh.inpMs)} ms, target under 200 ms)`,
        { inpMs: lh.inpMs },
      );
    }
  }
  return outcome(findings);
});
