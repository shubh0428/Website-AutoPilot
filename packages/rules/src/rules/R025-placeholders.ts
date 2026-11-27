// R025: placeholder or template text left live, and sentences in a different language than the page.
import type { RuleFinding } from "@autopilot/core";
import { detectLanguage, PLACEHOLDER_PATTERNS } from "../patterns";
import { defineRule, outcome } from "./define";

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  sv: "Swedish",
  de: "German",
  fr: "French",
  es: "Spanish",
  ar: "Arabic",
};

const PATTERNS = PLACEHOLDER_PATTERNS.map((p) => ({
  label: p.label,
  re: new RegExp(p.re.source, `${p.re.flags.replace("g", "")}g`),
}));

export const R025 = defineRule("R025", (ctx) => {
  const findings: RuleFinding[] = [];
  for (const page of ctx.crawl.pages) {
    if (page.status >= 400) continue;
    const cap = page.rendered ?? page.raw;
    const text = cap.visibleText;

    for (const { label, re } of PATTERNS) {
      const hits = [...new Set([...text.matchAll(re)].map((m) => m[0]))];
      if (hits.length === 0) continue;
      findings.push({
        pageUrl: page.url,
        severity: "medium",
        titlePlain: `Unfinished template text is live on this page: ${hits.slice(0, 3).join(", ")}`,
        evidence: {
          urls: [page.url],
          snippets: hits.map((h) => {
            const at = text.indexOf(h);
            return {
              label,
              text: text
                .slice(Math.max(0, at - 60), at + h.length + 60)
                .replace(/\s+/g, " ")
                .trim(),
            };
          }),
          numbers: { matches: hits.length },
          verified: true,
        },
      });
    }

    const pageLang = (cap.htmlLang ?? ctx.site.language).toLowerCase().slice(0, 2);
    const foreign = new Map<string, string[]>();
    for (const sentence of text.split(/\n|(?<=[.!?])\s+/)) {
      const lang = detectLanguage(sentence);
      if (!lang || lang === pageLang) continue;
      foreign.set(lang, [...(foreign.get(lang) ?? []), sentence.trim()]);
    }
    for (const [lang, sentences] of foreign) {
      const name = LANGUAGE_NAMES[lang] ?? lang;
      const pageName = LANGUAGE_NAMES[pageLang] ?? pageLang;
      findings.push({
        pageUrl: page.url,
        severity: "low",
        titlePlain: `Text in ${name} appears on a page set to ${pageName}`,
        evidence: {
          urls: [page.url],
          snippets: sentences.slice(0, 5).map((s) => ({ label: `${name} text`, text: s })),
          numbers: { sentences: sentences.length },
          verified: false,
        },
      });
    }
  }
  return outcome(findings);
});
