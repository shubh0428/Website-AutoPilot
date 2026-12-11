// R027: axe-core color-contrast violations (WCAG AA) on rendered pages.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

export const R027 = defineRule("R027", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => Array.isArray(p.rendered?.axeViolations));
  if (pages.length === 0) return untested();
  const findings: RuleFinding[] = [];
  for (const page of pages) {
    const hits = page.rendered!.axeViolations!.filter((v) => v.id === "color-contrast");
    const nodes = hits.reduce((s, v) => s + v.nodes, 0);
    if (hits.length === 0) continue;
    const serious = hits.some((v) => v.impact === "serious" || v.impact === "critical");
    findings.push({
      pageUrl: page.url,
      severity: serious ? "medium" : "low",
      titlePlain: `${nodes} ${nodes === 1 ? "place" : "places"} on this page ${nodes === 1 ? "has" : "have"} text that is hard to read because of low contrast`,
      evidence: {
        urls: [page.url],
        snippets: hits.map((v) => ({
          label: `Accessibility check (${v.impact ?? "unknown"} impact)`,
          text: v.help,
        })),
        numbers: { elements: nodes },
        // The colours the check actually measured, carried through so a fix can darken the real
        // value rather than guess one. Only those with both ends and a selector are any use.
        contrast: hits
          .flatMap((v) => v.measured ?? [])
          .filter((m) => m.selector && m.foreground && m.background),
        verified: true,
      },
    });
  }
  return outcome(findings);
});
