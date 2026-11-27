// R019: the same numeric claim ("1000+ clients") has different values across pages or against confirmed facts.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

const NOUNS =
  "clients?|customers?|developers?|languages?|experts?|projects?|years?|agents?|advisors?|properties|property|countries|country|employees?|staff|partners?|awards?|offices?|brands?|units?|homes?|families|family";

/** "<number>+ <up to two words> <noun>", for example "1000+ happy clients" or "50+ developer partners". */
const CLAIM_RE = new RegExp(`(\\d[\\d,.]*)\\s*\\+\\s+(?:[\\p{L}-]+\\s+){0,2}?(${NOUNS})\\b`, "giu");

/** Singular, lower case noun so "Clients" and "client" group together. */
export function claimKey(noun: string): string {
  const n = noun.toLowerCase();
  if (n === "properties") return "property";
  if (n === "countries") return "country";
  if (n === "families") return "family";
  return n.endsWith("s") ? n.slice(0, -1) : n;
}

const PLURALS: Record<string, string> = {
  property: "properties",
  country: "countries",
  family: "families",
  staff: "staff",
};

export function numericClaims(text: string): { key: string; value: number; text: string }[] {
  return [...text.matchAll(CLAIM_RE)].map((m) => ({
    key: claimKey(m[2]!),
    value: Number(m[1]!.replace(/,/g, "")),
    text: m[0],
  }));
}

function factNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\s*\d[\d,.]*\+?\s*$/.test(value))
    return Number(value.replace(/[,+\s]/g, ""));
  return null;
}

export const R019 = defineRule("R019", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => p.status < 400);
  if (pages.length === 0) return untested();
  // key -> value -> places it was seen
  const seen = new Map<string, Map<number, Set<string>>>();
  const add = (key: string, value: number, where: string) => {
    const byValue = seen.get(key) ?? new Map<number, Set<string>>();
    const places = byValue.get(value) ?? new Set<string>();
    places.add(where);
    byValue.set(value, places);
    seen.set(key, byValue);
  };
  for (const page of pages) {
    for (const c of numericClaims((page.rendered ?? page.raw).visibleText)) add(c.key, c.value, page.url);
  }
  for (const fact of ctx.facts) {
    if (!fact.confirmed) continue;
    const value = factNumber(fact.value);
    if (value === null) continue;
    const factKey = fact.key.toLowerCase();
    if (/found|establish|since/.test(factKey)) continue; // a founding year is not a count of years
    for (const key of seen.keys()) {
      if (factKey.includes(key)) add(key, value, "your confirmed facts");
    }
  }
  const findings: RuleFinding[] = [];
  for (const [key, byValue] of seen) {
    if (byValue.size < 2) continue;
    const plural = PLURALS[key] ?? `${key}s`;
    const values = [...byValue.keys()].sort((a, b) => b - a);
    const urls = new Set<string>();
    for (const places of byValue.values()) for (const p of places) if (p.startsWith("http")) urls.add(p);
    findings.push({
      severity: "medium",
      titlePlain: `Your site gives different numbers of ${plural}: ${values.map((v) => `${v}+`).join(" and ")}`,
      evidence: {
        urls: [...urls],
        snippets: values.map((v) => ({ label: `${v}+ ${plural}`, text: [...byValue.get(v)!].join(", ") })),
        numbers: Object.fromEntries(values.map((v) => [`${key}_${v}`, byValue.get(v)!.size])),
        verified: true,
      },
    });
  }
  return outcome(findings);
});
