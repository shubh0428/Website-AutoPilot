import type { OracleSummary } from "@autopilot/core";
import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { makeContext } from "../testing";
import { R021 } from "./R021-third-party-proof";

type Answer = OracleSummary["answers"][number];
const answer = (patch: Partial<Answer>): Answer => ({
  prompt: "best luxury real estate agency in Dubai",
  intent: "discovery",
  isBrand: false,
  assistant: "chatgpt",
  mentioned: false,
  citedUrls: [],
  competitors: [],
  answerText: "",
  ...patch,
});

describe("R021 third party proof", () => {
  it("is untested without AI answers or review facts", async () => {
    const r = await R021.test(makeContext(richkeyCrawl()));
    expect(r.tested).toBe(false);
  });

  it("flags AI answers that cite no profile of the brand", async () => {
    const oracle = {
      answers: [
        answer({ citedUrls: ["https://www.bayut.com/companies/other-agency", "https://rivalhomes.ae/"] }),
      ],
    };
    const r = await R021.test(makeContext(richkeyCrawl(), { oracle }));
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.evidence.numbers?.brandProfilesCited).toBe(0);
  });

  it("flags a zero review count", async () => {
    const r = await R021.test(
      makeContext(richkeyCrawl(), { facts: [{ key: "reviews_count", value: 0, confirmed: true }] }),
    );
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.titlePlain).toMatch(/no reviews/);
  });

  it("passes when AI cites a review profile of the brand and reviews exist", async () => {
    const oracle = { answers: [answer({ citedUrls: ["https://www.trustpilot.com/review/richkey.ae"] })] };
    const r = await R021.test(
      makeContext(richkeyCrawl(), { oracle, facts: [{ key: "reviews_count", value: 157, confirmed: true }] }),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
