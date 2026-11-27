// R020: business name, address and phone written differently across pages and confirmed facts.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

const PHONE_RE = /(?:\+|\b00)\s?\d[\d\s().-]{7,}\d|\b0\d{1,2}[\s-]?\d{3}[\s-]?\d{4}\b/g;
const ADDRESS_RE =
  /\b(?:street|st\.|road|rd\.|avenue|ave\.|building|tower|floor|suite|office|p\.?\s?o\.?\s?box|square|plaza)\b/i;

/** Digits only, compared on the last 8 digits so "+971 4 123 4567" and "04 123 4567" count as one number. */
const phoneKey = (s: string) => s.replace(/\D/g, "").slice(-8);

const tokens = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\d]+/gu) ?? []);

function overlap(a: Set<string>, b: Set<string>): number {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / Math.max(1, Math.min(a.size, b.size));
}

function brandRegex(brand: string): RegExp | null {
  const letters = brand.toLowerCase().replace(/[^\p{L}\d]/gu, "");
  if (letters.length < 4) return null;
  const body = [...letters].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s-]?");
  // Not part of a domain or an email address.
  return new RegExp(`(?<![@./\\p{L}\\d])${body}(?![\\p{L}\\d])(?!\\.[a-z])`, "giu");
}

const factText = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : null);

export const R020 = defineRule("R020", (ctx) => {
  const pages = ctx.crawl.pages.filter((p) => p.status < 400);
  const confirmed = ctx.facts.filter((f) => f.confirmed && /phone|name|brand|address/i.test(f.key));
  const sources: { where: string; text: string }[] = [
    ...pages.map((p) => ({ where: p.url, text: (p.rendered ?? p.raw).visibleText })),
    ...confirmed.flatMap((f) => {
      const t = factText(f.value);
      return t ? [{ where: `your confirmed facts (${f.key})`, text: t }] : [];
    }),
  ];
  if (sources.length < 2) return untested();
  const findings: RuleFinding[] = [];
  const urlsOf = (wheres: Iterable<string>) => [...new Set([...wheres].filter((w) => w.startsWith("http")))];

  // Phone numbers: different numbers, or the same number written in different ways.
  const phones = new Map<string, Map<string, Set<string>>>(); // number -> written form -> places
  for (const s of sources) {
    for (const m of s.text.matchAll(PHONE_RE)) {
      const written = m[0].trim();
      const key = phoneKey(written);
      if (key.length < 7) continue;
      const forms = phones.get(key) ?? new Map<string, Set<string>>();
      forms.set(written, (forms.get(written) ?? new Set<string>()).add(s.where));
      phones.set(key, forms);
    }
  }
  if (phones.size > 1) {
    const all = [...phones.values()].flatMap((forms) => [...forms.entries()]);
    findings.push({
      severity: "medium",
      titlePlain: `Your site shows ${phones.size} different phone numbers`,
      evidence: {
        urls: urlsOf(all.flatMap(([, w]) => [...w])),
        snippets: all.map(([written, w]) => ({ label: written, text: [...w].join(", ") })),
        numbers: { phoneNumbers: phones.size },
        verified: true,
      },
    });
  }
  for (const forms of phones.values()) {
    if (forms.size < 2) continue;
    findings.push({
      severity: "low",
      titlePlain: `Your phone number is written ${forms.size} different ways`,
      evidence: {
        urls: urlsOf([...forms.values()].flatMap((w) => [...w])),
        snippets: [...forms.entries()].map(([written, w]) => ({ label: written, text: [...w].join(", ") })),
        numbers: { formats: forms.size },
        verified: true,
      },
    });
  }

  // Brand name spelling: RichKey vs Rich Key vs Richkey.
  const brandFact = confirmed.find(
    (f) =>
      /^(?:brand|brand_name|business_name|company_name|name)$/i.test(f.key) && typeof f.value === "string",
  );
  const brand = (brandFact?.value as string | undefined) ?? ctx.site.domain.split(".")[0] ?? "";
  const re = brandRegex(brand);
  if (re) {
    const spellings = new Map<string, Set<string>>();
    for (const s of sources) {
      for (const m of s.text.matchAll(re)) {
        const form = m[0].replace(/\s+/g, " ");
        spellings.set(form, (spellings.get(form) ?? new Set<string>()).add(s.where));
      }
    }
    if (spellings.size > 1) {
      findings.push({
        severity: "low",
        titlePlain: `Your business name is spelled ${spellings.size} different ways: ${[...spellings.keys()].join(", ")}`,
        evidence: {
          urls: urlsOf([...spellings.values()].flatMap((w) => [...w])),
          snippets: [...spellings.entries()].map(([form, w]) => ({ label: form, text: [...w].join(", ") })),
          numbers: { spellings: spellings.size },
          verified: true,
        },
      });
    }
  }

  // Address: lines that look like the same address but are written differently.
  const lines = new Map<string, Set<string>>();
  for (const s of sources) {
    for (const line of s.text.split(/\n/)) {
      const l = line.trim();
      if (l.length > 200 || !/\d/.test(l) || !ADDRESS_RE.test(l)) continue;
      lines.set(l, (lines.get(l) ?? new Set<string>()).add(s.where));
    }
  }
  const addressFact = confirmed.find((f) => /address/i.test(f.key) && typeof f.value === "string");
  const anchor =
    (addressFact?.value as string | undefined) ??
    [...lines.entries()].sort((a, b) => b[1].size - a[1].size)[0]?.[0];
  if (anchor) {
    const anchorTokens = tokens(anchor);
    const norm = (s: string) => [...tokens(s)].join(" ");
    const variants = [...lines.entries()].filter(
      ([l]) => norm(l) !== norm(anchor) && overlap(tokens(l), anchorTokens) >= 0.5,
    );
    if (variants.length > 0) {
      findings.push({
        severity: "low",
        titlePlain: `Your address is written ${variants.length + 1} different ways`,
        evidence: {
          urls: urlsOf(variants.flatMap(([, w]) => [...w])),
          snippets: [
            { label: addressFact ? "Confirmed address" : "Most common address", text: anchor },
            ...variants.map(([l, w]) => ({ label: [...w].join(", "), text: l })),
          ],
          numbers: { variants: variants.length + 1 },
          verified: false,
        },
      });
    }
  }
  return outcome(findings);
});
