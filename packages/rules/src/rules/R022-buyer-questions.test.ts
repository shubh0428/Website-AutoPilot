import type { OracleSummary } from "@autopilot/core";
import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R022 } from "./R022-buyer-questions";

type Answer = OracleSummary["answers"][number];
const PROMPT = "Which agency sells off plan villas in Dubai Hills?";
const answer = (patch: Partial<Answer> = {}): Answer => ({
  prompt: PROMPT,
  intent: "discovery",
  isBrand: false,
  assistant: "chatgpt",
  mentioned: false,
  citedUrls: ["https://rivalhomes.ae/dubai-hills"],
  competitors: ["Rival Homes"],
  answerText: "Rival Homes sells off plan villas in Dubai Hills.",
  ...patch,
});

describe("R022 buyer questions", () => {
  it("is untested without AI answers", async () => {
    expect((await R022.test(makeContext(richkeyCrawl()))).tested).toBe(false);
  });

  it("flags a buyer question that no RichKey page answers", async () => {
    const r = await R022.test(
      makeContext(richkeyCrawl(), { oracle: { answers: [answer(), answer({ assistant: "perplexity" })] } }),
    );
    expect(r.passed).toBe(false);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.titlePlain).toContain(PROMPT);
  });

  it("passes when a page has a matching section", async () => {
    const url = "https://richkey.ae/";
    const html = healthyHtml({
      body: "Our listings.</p><h2>Off plan villas in Dubai Hills</h2><p>Prices and handover dates.",
    });
    const r = await R022.test(
      makeContext(makeCrawl(url, [makePage({ url, raw: html })]), { oracle: { answers: [answer()] } }),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });

  it("passes when the brand is mentioned", async () => {
    const r = await R022.test(
      makeContext(richkeyCrawl(), { oracle: { answers: [answer({ mentioned: true })] } }),
    );
    expect(r.passed).toBe(true);
  });
});
