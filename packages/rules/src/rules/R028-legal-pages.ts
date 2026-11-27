// R028: legal links that go nowhere (href "#" or javascript:), or no privacy or terms page linked from the home page.
import type { LinkInfo, RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

const LEGAL_RE = /\b(disclaimer|privacy|terms|imprint|impressum|cookies?|legal|conditions)\b/i;
const PRIVACY_RE = /privacy|datenschutz|gdpr/i;
const TERMS_RE = /terms|conditions|\btos\b/i;

const isDead = (href: string) => href.startsWith("#") || /^javascript:/i.test(href);

export const R028 = defineRule("R028", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => p.status < 400);
  if (pages.length === 0) return untested();
  const linksOf = (p: (typeof pages)[number]): LinkInfo[] => [...p.raw.links, ...(p.rendered?.links ?? [])];
  const findings: RuleFinding[] = [];

  // Dead legal links, grouped by link text across pages.
  const dead = new Map<string, Set<string>>();
  for (const page of pages) {
    for (const l of linksOf(page)) {
      if (!l.inFooter || !isDead(l.href) || !LEGAL_RE.test(l.text)) continue;
      dead.set(l.text, (dead.get(l.text) ?? new Set<string>()).add(page.url));
    }
  }
  for (const [text, where] of dead) {
    findings.push({
      pageUrl: [...where][0],
      severity: "high",
      titlePlain: `The "${text}" link in your footer goes nowhere`,
      evidence: {
        urls: [...where],
        snippets: [{ label: "Footer link", text: `${text} points to "#" instead of a real page` }],
        numbers: { pages: where.size },
        verified: true,
      },
    });
  }

  const home = pages.find((p) => p.pageType === "home") ?? pages.find((p) => p.path === "/");
  if (home) {
    const live = linksOf(home).filter((l) => !isDead(l.href));
    const hasLink = (re: RegExp) =>
      live.some((l) => {
        let path = l.href;
        try {
          path = new URL(l.href).pathname;
        } catch {
          // relative or odd href, test as written
        }
        return re.test(path) || re.test(l.text);
      });
    if (!hasLink(PRIVACY_RE)) {
      findings.push({
        pageUrl: home.url,
        severity: "high",
        titlePlain: "Your home page has no link to a privacy policy",
        evidence: { urls: [home.url], verified: true },
      });
    }
    if (!hasLink(TERMS_RE)) {
      findings.push({
        pageUrl: home.url,
        severity: "medium",
        titlePlain: "Your home page has no link to terms and conditions",
        evidence: { urls: [home.url], verified: true },
      });
    }
  }
  return outcome(findings);
});
