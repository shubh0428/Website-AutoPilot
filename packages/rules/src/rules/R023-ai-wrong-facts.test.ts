import type { Fact, OracleSummary } from "@autopilot/core";
import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { makeContext } from "../testing";
import { R023 } from "./R023-ai-wrong-facts";

type Answer = OracleSummary["answers"][number];
const answer = (answerText: string): Answer => ({
  prompt: "Tell me about RichKey Properties",
  intent: "brand",
  isBrand: true,
  assistant: "chatgpt",
  mentioned: true,
  citedUrls: ["https://richkey.ae/"],
  competitors: [],
  answerText,
});

const FACTS: Fact[] = [
  { key: "phone", value: "+971 4 123 4567", confirmed: true },
  { key: "founded_year", value: 2015, confirmed: true },
  { key: "clients_count", value: 500, confirmed: true },
];

describe("R023 AI wrong facts", () => {
  it("is untested without AI answers or confirmed facts", async () => {
    expect((await R023.test(makeContext(richkeyCrawl(), { facts: FACTS }))).tested).toBe(false);
    const oracle = { answers: [answer("RichKey was founded in 2012.")] };
    expect((await R023.test(makeContext(richkeyCrawl(), { oracle }))).tested).toBe(false);
  });

  it("flags a wrong phone, founding year and client count", async () => {
    const oracle = {
      answers: [
        answer("RichKey was founded in 2012 and has served over 1000 happy clients. Call +971 4 999 8888."),
      ],
    };
    const r = await R023.test(makeContext(richkeyCrawl(), { oracle, facts: FACTS }));
    expect(r.passed).toBe(false);
    expect(r.findings).toHaveLength(3);
    expect(r.findings.every((f) => f.severity === "high")).toBe(true);
    expect(r.findings.map((f) => f.titlePlain).join(" ")).toContain("2012");
  });

  it("passes when the answer matches the confirmed facts", async () => {
    const oracle = {
      answers: [answer("RichKey was founded in 2015 and has served 500+ clients. Call 04 123 4567.")],
    };
    const r = await R023.test(makeContext(richkeyCrawl(), { oracle, facts: FACTS }));
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
