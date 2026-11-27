import type { OracleSummary } from "@autopilot/core";
import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { makeContext } from "../testing";
import { R024 } from "./R024-competitor-citations";

type Answer = OracleSummary["answers"][number];
const answer = (patch: Partial<Answer>): Answer => ({
  prompt: "best off plan projects in Dubai",
  intent: "discovery",
  isBrand: false,
  assistant: "chatgpt",
  mentioned: false,
  citedUrls: [],
  competitors: [],
  answerText: "",
  ...patch,
});

describe("R024 competitor citations", () => {
  it("is untested without non brand AI answers", async () => {
    expect((await R024.test(makeContext(richkeyCrawl()))).tested).toBe(false);
    const oracle = { answers: [answer({ isBrand: true, citedUrls: ["https://rival.ae/"] })] };
    expect((await R024.test(makeContext(richkeyCrawl(), { oracle }))).tested).toBe(false);
  });

  it("flags prompts where only competitors are cited", async () => {
    const oracle = {
      answers: [
        answer({ citedUrls: ["https://www.rivalhomes.ae/projects", "https://bayut.com/x"] }),
        answer({ assistant: "perplexity", citedUrls: ["https://rivalhomes.ae/other"] }),
      ],
    };
    const r = await R024.test(makeContext(richkeyCrawl(), { oracle }));
    expect(r.passed).toBe(false);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.titlePlain).toBe(
      'AI cites rivalhomes.ae, bayut.com instead of your site for "best off plan projects in Dubai"',
    );
  });

  it("passes when the client site is cited", async () => {
    const oracle = {
      answers: [answer({ citedUrls: ["https://rivalhomes.ae/", "https://www.richkey.ae/projects"] })],
    };
    const r = await R024.test(makeContext(richkeyCrawl(), { oracle }));
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
