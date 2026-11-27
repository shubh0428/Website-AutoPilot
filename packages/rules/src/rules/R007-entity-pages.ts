// R007: no page for each product, project or location. Two conservative sources:
// 1. fact lists (keys like "projects", "products", "locations" holding arrays of names),
// 2. repeated cards on rendered pages: 3 or more sibling elements of the same tag and class,
//    each with one H3.
// A name "has a page" when its card contains a link, a crawled page path or an internal link
// contains its slug, or a link text equals the name. With neither source available the rule is untested.
import * as cheerio from "cheerio";
import type { CrawlPage, RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

const ENTITY_KEYS = [
  "projects",
  "products",
  "locations",
  "properties",
  "listings",
  "developers",
  "services",
  "areas",
];

const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

function entityName(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const n = o.name ?? o.title;
    return typeof n === "string" && n.trim() ? n.trim() : null;
  }
  return null;
}

interface Card {
  sig: string;
  name: string;
  linked: boolean;
}

/** Cards in groups of 3+ same looking siblings on one rendered page. */
function cardsOnPage(html: string): Card[] {
  const $ = cheerio.load(html);
  const groups = new Map<unknown, Card[]>();
  $("h3").each((_, el) => {
    const card = $(el).parent();
    const container = card.parent().get(0);
    const cardEl = card.get(0);
    if (!container || !cardEl || card.is("body, main, section, article") || card.find("h3").length !== 1)
      return;
    const name = $(el).text().replace(/\s+/g, " ").trim();
    if (!name) return;
    const list = groups.get(container) ?? [];
    list.push({
      sig: `${cardEl.tagName}.${card.attr("class") ?? ""}`,
      name,
      linked: card.find("a[href]").length > 0 || card.closest("a[href]").length > 0,
    });
    groups.set(container, list);
  });
  return [...groups.values()]
    .filter((cards) => cards.length >= 3 && cards.every((c) => c.sig === cards[0]!.sig))
    .flat();
}

function hasOwnPage(name: string, pages: CrawlPage[]): boolean {
  const slug = slugify(name);
  if (slug.length < 3) return true; // too short to tell: never flag
  const lower = name.toLowerCase();
  return pages.some(
    (p) =>
      p.path.toLowerCase().includes(slug) ||
      (p.rendered ?? p.raw).links.some((l) => {
        if (!l.internal) return false;
        if (l.text.toLowerCase() === lower) return true;
        try {
          return new URL(l.href).pathname.toLowerCase().includes(slug);
        } catch {
          return false;
        }
      }),
  );
}

export const R007 = defineRule("R007", (ctx) => {
  const { pages } = ctx.crawl;
  const sources: { pageUrl?: string; label: string; names: string[]; linked: Set<string>; urls: string[] }[] =
    [];

  for (const fact of ctx.facts) {
    if (!ENTITY_KEYS.includes(fact.key.toLowerCase()) || !Array.isArray(fact.value)) continue;
    const names = [...new Set(fact.value.map(entityName).filter((n): n is string => n !== null))];
    if (names.length)
      sources.push({
        label: fact.key.toLowerCase(),
        names,
        linked: new Set(),
        urls: fact.sourceUrl ? [fact.sourceUrl] : [],
      });
  }
  for (const page of pages) {
    if (!page.rendered || page.status >= 400) continue;
    const cards = cardsOnPage(page.rendered.html);
    if (cards.length === 0) continue;
    sources.push({
      pageUrl: page.url,
      label: "items",
      names: [...new Set(cards.map((c) => c.name))],
      linked: new Set(cards.filter((c) => c.linked).map((c) => c.name)),
      urls: [page.url],
    });
  }
  if (sources.length === 0) return untested();

  const findings: RuleFinding[] = [];
  for (const s of sources) {
    const missing = s.names.filter((n) => !s.linked.has(n) && !hasOwnPage(n, pages));
    if (missing.length === 0) continue;
    const examples = missing.slice(0, 2).join(" and ");
    findings.push({
      pageUrl: s.pageUrl,
      severity: "medium",
      titlePlain: `Your site shows ${missing.length} ${s.label}, such as ${examples}, that have no page of their own, so people searching for them cannot find you.`,
      evidence: {
        urls: s.urls,
        snippets: [{ label: `${s.label} without a page`, text: missing.slice(0, 20).join(", ") }],
        numbers: { withoutPage: missing.length, total: s.names.length },
        verified: false,
      },
    });
  }
  return outcome(findings);
});
