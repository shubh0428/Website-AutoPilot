// R016: schema present but invalid. Basic offline validator over every JSON-LD entry: unreadable
// JSON, missing @context (when no entry on the page has one, since @graph members inherit it) or
// @type, and missing required fields for common types (nested objects are checked too).
import type { CrawlPage, RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";
import { isLive } from "./R003-broken-links";

type Json = Record<string, unknown>;

const ORG_TYPES = new Set([
  "Organization",
  "LocalBusiness",
  "Corporation",
  "RealEstateAgent",
  "ProfessionalService",
  "Store",
  "Restaurant",
]);

const typeList = (o: Json): string[] => {
  const t = o["@type"];
  return (Array.isArray(t) ? t : [t]).filter((v): v is string => typeof v === "string");
};
const isBlank = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** Problems with one object and its nested objects. */
function check(o: Json, path: string, out: string[]): void {
  const ts = typeList(o);
  const label = ts.join("/") || path;
  if (ts.some((t) => ORG_TYPES.has(t)) && isBlank(o.name)) out.push(`${label} has no name`);
  if (ts.includes("Product")) {
    if (isBlank(o.name)) out.push(`${label} has no name`);
    if (isBlank(o.offers) && isBlank(o.aggregateRating) && isBlank(o.review))
      out.push(`${label} has no offers, rating or review`);
  }
  if (ts.includes("BreadcrumbList") && isBlank(o.itemListElement)) out.push(`${label} has no items`);
  if (ts.includes("AggregateRating") && isBlank(o.ratingValue)) out.push(`${label} has no rating value`);
  if (ts.includes("FAQPage") && isBlank(o.mainEntity)) out.push(`${label} has no questions`);
  for (const [k, v] of Object.entries(o)) {
    if (k.startsWith("@")) continue;
    for (const child of Array.isArray(v) ? v : [v]) {
      if (child && typeof child === "object") check(child as Json, `${label}.${k}`, out);
    }
  }
}

function entries(page: CrawlPage): unknown[] {
  const seen = new Set<string>();
  return [...page.raw.jsonld, ...(page.rendered?.jsonld ?? [])].filter((e) => {
    const key = JSON.stringify(e);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const R016 = defineRule("R016", (ctx) => {
  const pages = ctx.crawl.pages.filter(isLive).map((p) => ({ page: p, items: entries(p) }));
  if (!pages.some((p) => p.items.length > 0)) return untested();

  const findings: RuleFinding[] = [];
  for (const { page, items } of pages) {
    const problems: string[] = [];
    let unreadable = 0;
    const objects = items.filter((e): e is Json => Boolean(e) && typeof e === "object" && !Array.isArray(e));
    const pageHasContext = objects.some((o) => !isBlank(o["@context"]));
    for (const o of objects) {
      if (o["@invalid"]) {
        unreadable++;
        problems.push(`unreadable block: ${String(o.raw ?? "").slice(0, 80)}`);
        continue;
      }
      if (!pageHasContext) problems.push(`${typeList(o).join("/") || "block"} has no @context`);
      if (typeList(o).length === 0) problems.push("block has no @type");
      check(o, "block", problems);
    }
    if (problems.length === 0) continue;
    findings.push({
      pageUrl: page.url,
      severity: unreadable > 0 ? "high" : "medium",
      titlePlain:
        unreadable > 0
          ? "The structured data on this page is broken and cannot be read, so search engines ignore it."
          : "The structured data on this page is missing required details, so search engines may ignore it.",
      evidence: {
        urls: [page.url],
        snippets: [...new Set(problems)].slice(0, 10).map((text) => ({ label: "Problem", text })),
        numbers: { problems: problems.length, unreadableBlocks: unreadable },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
