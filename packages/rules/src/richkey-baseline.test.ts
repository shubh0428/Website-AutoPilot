// P1 acceptance test (spec section 25): the RichKey baseline must reproduce through the full rule set.
import type { RuleResult } from "@autopilot/core";
import { botReadability } from "@autopilot/core";
import { beforeAll, describe, expect, it } from "vitest";
import { runRules } from "./engine";
import { RICHKEY_BASELINE, richkeyCrawl } from "./fixtures/richkey";
import { ALL_RULES_IMPL } from "./rules";
import { makeContext } from "./testing";

const crawl = richkeyCrawl();
const home = crawl.pages[0]!;
let results: RuleResult[] = [];
const result = (id: string) => {
  const r = results.find((x) => x.ruleId === id);
  if (!r) throw new Error(`no result for ${id}`);
  return r;
};
const text = (r: RuleResult) => JSON.stringify(r.findings);

describe("RichKey baseline (P1 acceptance)", () => {
  beforeAll(async () => {
    results = await runRules(ALL_RULES_IMPL, makeContext(crawl));
  });

  it("runs all 32 rules without errors", () => {
    expect(results).toHaveLength(32);
    expect(results.filter((r) => "error" in r)).toEqual([]);
  });

  it("matches the raw and rendered word counts and Bot Readability", () => {
    expect(home.raw.wordCount).toBe(RICHKEY_BASELINE.rawHomeWords);
    expect(home.rendered?.wordCount).toBe(RICHKEY_BASELINE.renderedHomeWords);
    const score = botReadability([{ rawWords: home.raw.wordCount, renderedWords: home.rendered!.wordCount }]);
    expect(score).toBeCloseTo(RICHKEY_BASELINE.botReadabilityPercent, 1);
  });

  it("R001 fails: the content needs JavaScript", () => {
    expect(result("R001")).toMatchObject({ tested: true, passed: false });
  });

  it("R002 fails: missing pages answer 200 (soft 404)", () => {
    expect(result("R002")).toMatchObject({ tested: true, passed: false });
  });

  it("R006 and R031 report /admin/leads", () => {
    expect(result("R006").passed).toBe(false);
    expect(text(result("R006"))).toContain(RICHKEY_BASELINE.adminInSitemap);
    expect(result("R031").passed).toBe(false);
    expect(text(result("R031"))).toContain(RICHKEY_BASELINE.adminInSitemap);
  });

  it("R012 finds 0 rendered H1 on the home page", () => {
    expect(home.rendered?.h1).toHaveLength(RICHKEY_BASELINE.renderedHomeH1Count);
    const r = result("R012");
    expect(r.passed).toBe(false);
    expect(r.findings.some((f) => f.pageUrl === home.url)).toBe(true);
  });

  it("R019 finds the clients conflict", () => {
    expect(result("R019").findings.map((f) => f.titlePlain)).toContain(
      "Your site gives different numbers of clients: 1000+ and 500+",
    );
  });

  it("R025 finds ###PHONE###", () => {
    expect(text(result("R025"))).toContain(RICHKEY_BASELINE.placeholder);
  });

  it("R032 reports 21 drafts", () => {
    const r = result("R032");
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.evidence.numbers?.drafts).toBe(21);
  });
});
