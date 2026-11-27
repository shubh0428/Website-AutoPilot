// R008: orphan pages and weak internal links: 0 or 1 inbound internal links, or click depth > 3.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome } from "./define";
import { isLive } from "./R003-broken-links";

export const R008 = defineRule("R008", (ctx) => {
  const findings: RuleFinding[] = [];
  for (const page of ctx.crawl.pages) {
    if (page.pageType === "home" || page.path === "/" || !isLive(page)) continue;
    const inbound = page.inboundInternalLinks;
    const deep = page.depth > 3;
    if (inbound > 1 && !deep) continue;
    const titlePlain =
      inbound === 0
        ? "No other page on your site links to this page, so visitors and search engines rarely find it."
        : inbound === 1
          ? "Only one other page on your site links to this page, so visitors and search engines rarely find it."
          : `This page is ${page.depth} clicks away from your home page, too deep for visitors and search engines to find easily.`;
    findings.push({
      pageUrl: page.url,
      severity: inbound === 0 ? "medium" : "low",
      titlePlain,
      evidence: {
        urls: [page.url],
        numbers: { inboundLinks: inbound, clickDepth: page.depth },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
