// R006: thin sitemap, no lastmod, private URLs listed. Uses only what Scout already fetched:
// this rule never requests anything, and private URLs are reported, never opened.
import type { RuleFinding } from "@autopilot/core";
import { isPrivatePath } from "../patterns";
import { defineRule, outcome } from "./define";
import { isLive, normUrl } from "./R003-broken-links";

export const R006 = defineRule("R006", (ctx) => {
  const { crawl } = ctx;
  const sm = crawl.sitemap;
  const source = sm?.sources[0] ?? `${crawl.origin}/sitemap.xml`;
  if (!sm || sm.status >= 400 || sm.urls.length === 0) {
    return outcome([
      {
        pageUrl: source,
        severity: "high",
        titlePlain:
          "Your site has no working sitemap, so search engines and AI tools can miss some of your pages.",
        evidence: {
          urls: [source],
          numbers: sm ? { status: sm.status, urls: sm.urls.length } : undefined,
          verified: true,
        },
      },
    ]);
  }

  const findings: RuleFinding[] = [];
  const total = sm.urls.length;

  const privateUrls = sm.urls.map((u) => u.loc).filter((loc) => isPrivatePath(loc));
  if (privateUrls.length > 0) {
    findings.push({
      pageUrl: source,
      severity: "critical",
      titlePlain: `Your sitemap lists ${privateUrls.length} private admin or login addresses, which tells everyone where they are.`,
      evidence: {
        urls: [source, ...privateUrls],
        snippets: [{ label: "Private addresses in the sitemap", text: privateUrls.join(", ") }],
        numbers: { privateUrls: privateUrls.length },
        verified: true,
      },
    });
  }

  const listed = new Set(sm.urls.map((u) => normUrl(u.loc)));
  const byUrl = new Map(crawl.pages.map((p) => [normUrl(p.url), p]));

  const errorUrls = sm.urls.map((u) => u.loc).filter((loc) => (byUrl.get(normUrl(loc))?.status ?? 0) >= 400);
  if (errorUrls.length > 0) {
    findings.push({
      pageUrl: source,
      severity: "medium",
      titlePlain: `Your sitemap sends search engines to ${errorUrls.length} pages that show an error.`,
      evidence: {
        urls: [source, ...errorUrls],
        numbers: { errorUrls: errorUrls.length },
        verified: true,
      },
    });
  }

  const missing = crawl.pages
    .filter((p) => isLive(p) && !/noindex/i.test(p.raw.metaRobots ?? ""))
    .filter((p) => !p.raw.canonical || normUrl(p.raw.canonical) === normUrl(p.url))
    .filter((p) => !listed.has(normUrl(p.url)))
    .map((p) => p.url);
  if (missing.length > 0) {
    findings.push({
      pageUrl: source,
      severity: "medium",
      titlePlain: `${missing.length} of your public pages are not in your sitemap, so search engines may find them late or not at all.`,
      evidence: {
        urls: [source, ...missing],
        numbers: { missingPages: missing.length, sitemapUrls: total },
        verified: true,
      },
    });
  }

  const withoutLastmod = sm.urls.filter((u) => !u.lastmod?.trim()).length;
  if (withoutLastmod > 0) {
    findings.push({
      pageUrl: source,
      severity: "low",
      titlePlain: `${withoutLastmod} of the ${total} pages in your sitemap do not say when they last changed, so search engines revisit updates slowly.`,
      evidence: { urls: [source], numbers: { withoutLastmod, sitemapUrls: total }, verified: true },
    });
  }
  return outcome(findings);
});
