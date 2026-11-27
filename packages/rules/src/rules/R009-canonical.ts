// R009: duplicate or missing canonical tags. Flags pages without a canonical, canonicals on another
// domain, canonicals pointing at a crawled page that does not answer 200, and pages that call
// themselves a copy of a crawled page whose title and length clearly differ.
import type { CrawlPage, RuleFinding } from "@autopilot/core";
import { defineRule, outcome } from "./define";
import { isLive, normUrl } from "./R003-broken-links";

const host = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** Different title, or word counts more than 30% apart. */
function contentDiffers(a: CrawlPage, b: CrawlPage): boolean {
  const ca = a.rendered ?? a.raw;
  const cb = b.rendered ?? b.raw;
  if ((ca.title ?? "") !== (cb.title ?? "")) return true;
  const max = Math.max(ca.wordCount, cb.wordCount, 1);
  return Math.abs(ca.wordCount - cb.wordCount) / max > 0.3;
}

export const R009 = defineRule("R009", (ctx) => {
  const pages = ctx.crawl.pages.filter(isLive);
  const byUrl = new Map(ctx.crawl.pages.map((p) => [normUrl(p.url), p]));
  const findings: RuleFinding[] = [];
  const missing: string[] = [];
  const copies = new Map<string, string[]>(); // canonical target url to pages pointing at it

  for (const page of pages) {
    const canonical = page.raw.canonical ?? page.rendered?.canonical ?? null;
    if (!canonical) {
      missing.push(page.url);
      continue;
    }
    if (host(canonical) !== host(page.url)) {
      findings.push({
        pageUrl: page.url,
        severity: "high",
        titlePlain:
          "This page tells search engines that the main version lives on another website, so this page will not rank.",
        evidence: {
          urls: [page.url, canonical],
          snippets: [{ label: "Canonical", text: canonical }],
          verified: true,
        },
      });
      continue;
    }
    if (normUrl(canonical) === normUrl(page.url)) continue;
    const target = byUrl.get(normUrl(canonical));
    if (!target) continue;
    if (target.status !== 200) {
      findings.push({
        pageUrl: page.url,
        severity: "high",
        titlePlain: `This page tells search engines its main version is a page that does not work (status ${target.status}).`,
        evidence: { urls: [page.url, canonical], numbers: { targetStatus: target.status }, verified: true },
      });
    } else if (contentDiffers(page, target)) {
      copies.set(target.url, [...(copies.get(target.url) ?? []), page.url]);
    }
  }

  for (const [target, from] of copies) {
    findings.push({
      pageUrl: from.length === 1 ? from[0] : undefined,
      severity: "medium",
      titlePlain: `${from.length} pages with their own content tell search engines they are copies of another page, so they will not rank.`,
      evidence: { urls: [target, ...from], numbers: { pages: from.length }, verified: false },
    });
  }
  if (missing.length > 0) {
    findings.push({
      pageUrl: missing.length === 1 ? missing[0] : undefined,
      severity: "medium",
      titlePlain: `${missing.length} pages do not tell search engines which address is their main one, so the wrong version can rank.`,
      evidence: { urls: missing, numbers: { pages: missing.length }, verified: true },
    });
  }
  return outcome(findings);
});
