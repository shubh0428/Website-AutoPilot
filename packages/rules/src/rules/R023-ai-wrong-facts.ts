// R023: AI answers state a value for a brand fact that differs from the confirmed value in the Fact Registry.
import type { Fact, RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

const PHONE_RE = /(?:\+|\b00)\s?\d[\d\s().-]{7,}\d|\b0\d{1,2}[\s-]?\d{3}[\s-]?\d{4}\b/g;
const FOUNDED_RE =
  /\b(?:founded|established|started|launched|since|opened)\b[^.\d]{0,20}((?:19|20)\d{2})\b/gi;
const GENERIC_KEY_WORDS = new Set(["count", "number", "total", "num", "of", "the", "google", "site"]);

/** Last 8 digits, so international and local forms of one number compare equal. */
const digits = (s: string) => s.replace(/\D/g, "").slice(-8);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Values the answer states for one fact, as comparable strings. */
function statedValues(fact: Fact, answer: string): { stated: string; same: boolean }[] {
  const key = fact.key.toLowerCase();
  const value = String(fact.value);
  if (key.includes("phone")) {
    const want = digits(value);
    return [...answer.matchAll(PHONE_RE)].map((m) => ({ stated: m[0].trim(), same: digits(m[0]) === want }));
  }
  if (/found|establish|since|year_started/.test(key)) {
    return [...answer.matchAll(FOUNDED_RE)].map((m) => ({ stated: m[1]!, same: m[1] === value.trim() }));
  }
  const want = typeof fact.value === "number" ? fact.value : Number(value.replace(/[,+\s]/g, ""));
  if (!Number.isFinite(want)) return [];
  const words = key.split(/[^a-z]+/).filter((w) => w.length >= 3 && !GENERIC_KEY_WORDS.has(w));
  const noun = words[0];
  if (!noun) return [];
  const stem = noun.endsWith("s") ? noun.slice(0, -1) : noun;
  const re = new RegExp(`(\\d[\\d,.]*)\\s*\\+?\\s+(?:[\\p{L}-]+\\s+){0,2}?${escape(stem)}`, "giu");
  return [...answer.matchAll(re)].map((m) => ({
    stated: m[0],
    same: Number(m[1]!.replace(/,/g, "")) === want,
  }));
}

export const R023 = defineRule("R023", (ctx) => {
  const answers = ctx.oracle?.answers ?? [];
  const facts = ctx.facts.filter(
    (f) => f.confirmed && (typeof f.value === "string" || typeof f.value === "number"),
  );
  if (answers.length === 0 || facts.length === 0) return untested();
  const findings: RuleFinding[] = [];
  for (const fact of facts) {
    const wrong = answers.flatMap((a) =>
      statedValues(fact, a.answerText)
        .filter((s) => !s.same)
        .map((s) => ({ ...s, assistant: a.assistant, prompt: a.prompt, urls: a.citedUrls })),
    );
    if (wrong.length === 0) continue;
    const assistants = [...new Set(wrong.map((w) => w.assistant))];
    findings.push({
      severity: "high",
      titlePlain: `${assistants.join(" and ")} ${assistants.length > 1 ? "give" : "gives"} a wrong ${fact.key.replace(/_/g, " ")}: "${wrong[0]!.stated}" instead of "${String(fact.value)}"`,
      evidence: {
        urls: [...new Set(wrong.flatMap((w) => w.urls))].slice(0, 10),
        snippets: [
          { label: "Confirmed value", text: String(fact.value) },
          ...wrong.map((w) => ({ label: `${w.assistant}: ${w.prompt}`, text: w.stated })),
        ],
        numbers: { wrongAnswers: wrong.length },
        verified: true,
      },
    });
  }
  return outcome(findings);
});
