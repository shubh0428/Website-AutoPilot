// R022: buyer questions from the prompt panel where AI never mentions the brand and no page answers the question.
import type { RuleFinding } from "@autopilot/core";
import { defineRule, outcome, untested } from "./define";

const STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "you",
  "your",
  "are",
  "what",
  "which",
  "who",
  "how",
  "why",
  "when",
  "where",
  "best",
  "top",
  "can",
  "does",
  "do",
  "is",
  "in",
  "of",
  "to",
  "a",
  "an",
  "on",
  "at",
  "or",
  "me",
  "my",
  "i",
  "should",
  "there",
  "any",
  "near",
  "good",
  "most",
  "some",
  "from",
  "about",
  "this",
  "that",
  "much",
  "many",
  "will",
  "would",
  "get",
  "need",
]);

export function questionKeywords(prompt: string): string[] {
  const words = prompt.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];
  return [...new Set(words.filter((w) => w.length >= 3 && !STOPWORDS.has(w)))];
}

const share = (text: string, keywords: string[]) => {
  const t = text.toLowerCase();
  return keywords.filter((k) => t.includes(k)).length / keywords.length;
};

export const R022 = defineRule("R022", (ctx) => {
  const answers = ctx.oracle?.answers ?? [];
  if (answers.length === 0) return untested();
  const byPrompt = new Map<string, typeof answers>();
  for (const a of answers) byPrompt.set(a.prompt, [...(byPrompt.get(a.prompt) ?? []), a]);
  const pages = ctx.crawl.pages
    .filter((p) => p.status < 400)
    .map((p) => ({ url: p.url, cap: p.rendered ?? p.raw }));

  const findings: RuleFinding[] = [];
  for (const [prompt, list] of byPrompt) {
    if (list.some((a) => a.mentioned)) continue;
    const keywords = questionKeywords(prompt);
    if (keywords.length === 0) continue;
    // A page answers the question when a heading carries most of the keywords or one paragraph carries all of them.
    const answered = pages.some(
      ({ cap }) =>
        cap.headings.some((h) => share(h.text, keywords) >= 0.6) ||
        cap.visibleText.split("\n").some((line) => share(line, keywords) === 1),
    );
    if (answered) continue;
    findings.push({
      severity: "medium",
      titlePlain: `No page on your site answers the buyer question "${prompt}" and AI does not mention you for it`,
      evidence: {
        urls: [...new Set(list.flatMap((a) => a.citedUrls))].slice(0, 10),
        snippets: [
          { label: "Question", text: prompt },
          { label: "Keywords looked for", text: keywords.join(", ") },
          ...list.map((a) => ({ label: `${a.assistant} answer`, text: a.answerText.slice(0, 300) })),
        ],
        numbers: { assistants: list.length, pagesChecked: pages.length },
        verified: false,
      },
    });
  }
  return outcome(findings);
});
