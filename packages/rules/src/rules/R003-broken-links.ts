// R003: broken internal links and dead pages (status >= 400, or "not found" text on a 200).
// Also exports small page helpers reused by the other crawl based rules (R001 to R016).
import type { CrawlPage, PageCapture, RuleFinding } from "@autopilot/core";
import { isPrivatePath, NOT_FOUND_TEXT_RE } from "../patterns";
import { defineRule, outcome } from "./define";

/** The view a person gets: the rendered capture when we have one, else the raw fetch. */
export const primary = (page: CrawlPage): PageCapture => page.rendered ?? page.raw;

/**
 * A 2xx page that shows a "not found" message. Matches in the title or H1 always count; matches
 * in body text only count on short pages, so an article that mentions "page not found" is not flagged.
 */
export function looksNotFound(page: CrawlPage): boolean {
  const cap = primary(page);
  if (NOT_FOUND_TEXT_RE.test([cap.title ?? "", ...cap.h1].join(" "))) return true;
  return cap.wordCount < 150 && NOT_FOUND_TEXT_RE.test(cap.visibleText);
}

/** A public page that answered 2xx with real content. */
export const isLive = (page: CrawlPage): boolean =>
  page.status >= 200 && page.status < 300 && !isPrivatePath(page.url) && !looksNotFound(page);

/** Comparable form of a URL: no protocol, no www, no trailing slash, no hash. */
export function normUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/+$/, "");
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${path}${u.search}`;
  } catch {
    return url.replace(/\/+$/, "");
  }
}

interface Target {
  url: string;
  status: number;
  soft: boolean;
  text: string;
  from: Set<string>;
}

export const R003 = defineRule("R003", (ctx) => {
  const { crawl } = ctx;
  const targets = new Map<string, Target>();
  const add = (url: string, status: number, soft: boolean, text = ""): Target => {
    const key = normUrl(url);
    let t = targets.get(key);
    if (!t) {
      t = { url, status, soft, text, from: new Set() };
      targets.set(key, t);
    }
    return t;
  };

  for (const bl of crawl.brokenLinks ?? []) {
    if (!bl.internal || bl.status < 400) continue;
    // Login and admin areas answer 401 or 403 on purpose; they are not broken.
    if (isPrivatePath(bl.to) && (bl.status === 401 || bl.status === 403)) continue;
    add(bl.to, bl.status, false).from.add(bl.from);
  }
  for (const page of crawl.pages) {
    if (page.status >= 400) add(page.url, page.status, false);
    else if (page.status >= 200 && page.status < 300 && looksNotFound(page)) {
      add(page.url, page.status, true, primary(page).visibleText.replace(/\s+/g, " ").slice(0, 160));
    }
  }
  if (targets.size > 0) {
    for (const page of crawl.pages) {
      const self = normUrl(page.url);
      for (const link of primary(page).links) {
        if (!link.internal) continue;
        const key = normUrl(link.href);
        if (key === self) continue;
        targets.get(key)?.from.add(page.url);
      }
    }
  }

  const findings: RuleFinding[] = [];
  for (const t of targets.values()) {
    const from = [...t.from];
    const linked = from.length > 0;
    const titlePlain = t.soft
      ? linked
        ? `This page shows visitors a page not found message, and ${from.length} of your pages link to it.`
        : "This page shows visitors a page not found message even though it looks like a working page."
      : linked
        ? `This page is missing (error ${t.status}), and ${from.length} of your pages link to it.`
        : `This page is missing (error ${t.status}), so anyone who reaches it hits a dead end.`;
    findings.push({
      pageUrl: t.url,
      severity: linked ? "high" : "medium",
      titlePlain,
      evidence: {
        urls: [t.url, ...from],
        snippets: t.soft && t.text ? [{ label: "What visitors see", text: t.text }] : undefined,
        numbers: { status: t.status, linkingPages: from.length },
        verified: true,
      },
    });
  }
  // Links to other websites that answer 404 or 410 (C12). Evidence lists only the dead external
  // address, which routes the fix to outbound link repair; the linking pages go in a snippet.
  const outbound = new Map<string, { status: number; from: Set<string> }>();
  for (const bl of crawl.brokenLinks ?? []) {
    if (bl.internal || (bl.status !== 404 && bl.status !== 410)) continue;
    const o = outbound.get(bl.to) ?? { status: bl.status, from: new Set<string>() };
    o.from.add(bl.from);
    outbound.set(bl.to, o);
  }
  for (const [to, o] of outbound) {
    const from = [...o.from];
    findings.push({
      pageUrl: to,
      severity: "low",
      titlePlain: `A link to another website is dead (error ${o.status}), and ${from.length} of your pages use it.`,
      evidence: {
        urls: [to],
        snippets: [{ label: "Linked from", text: from.slice(0, 5).join(", ") }],
        numbers: { status: o.status, linkingPages: from.length },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
