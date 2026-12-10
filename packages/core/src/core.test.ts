import { describe, expect, it } from "vitest";
import {
  AGENTS,
  ALL_RULES,
  aiShareOfVoice,
  botReadability,
  canAutoMerge,
  cardMessage,
  citationShare,
  comparePriority,
  countWords,
  effectiveTier,
  hasDashes,
  needsApproval,
  siteHealth,
  stripDashes,
  suggestedApprovalMode,
  BOTS,
} from "./index";

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe("tiers", () => {
  it("red always needs a human", () => {
    for (const approvalMode of ["strict", "standard", "trusted"] as const) {
      expect(needsApproval("red", { approvalMode, trustMonthStarted: null })).toBe(true);
    }
  });
  it("strict waits for everything, standard ships green, trusted ships amber", () => {
    expect(needsApproval("green", { approvalMode: "strict", trustMonthStarted: null })).toBe(true);
    expect(needsApproval("green", { approvalMode: "standard", trustMonthStarted: null })).toBe(false);
    expect(needsApproval("amber", { approvalMode: "standard", trustMonthStarted: null })).toBe(true);
    expect(needsApproval("amber", { approvalMode: "trusted", trustMonthStarted: null })).toBe(false);
  });
  it("month one runs green as amber in strict mode", () => {
    expect(effectiveTier("green", { approvalMode: "strict", trustMonthStarted: day(-3) })).toBe("amber");
    expect(effectiveTier("green", { approvalMode: "strict", trustMonthStarted: day(-40) })).toBe("green");
    expect(effectiveTier("green", { approvalMode: "standard", trustMonthStarted: day(-3) })).toBe("green");
  });
  it("suggests standard only after 30 days, 10 approvals and no rollback", () => {
    const site = { approvalMode: "strict" as const, trustMonthStarted: day(-31) };
    expect(suggestedApprovalMode(site, { approvedFixes: 10, rollbacks: 0 })).toBe("standard");
    expect(suggestedApprovalMode(site, { approvedFixes: 10, rollbacks: 1 })).toBe("strict");
    expect(suggestedApprovalMode(site, { approvedFixes: 9, rollbacks: 0 })).toBe("strict");
    expect(
      suggestedApprovalMode({ ...site, trustMonthStarted: day(-5) }, { approvedFixes: 50, rollbacks: 0 }),
    ).toBe("strict");
  });
  it("auto merge needs every condition", () => {
    const base = {
      tier: "green" as const,
      checksGreen: true,
      judgePassed: true,
      autoMergeEnabled: true,
      branchProtectionAllows: true,
      site: { approvalMode: "standard" as const, trustMonthStarted: null },
    };
    expect(canAutoMerge(base)).toBe(true);
    expect(canAutoMerge({ ...base, judgePassed: false })).toBe(false);
    expect(canAutoMerge({ ...base, tier: "amber" })).toBe(false);
    expect(canAutoMerge({ ...base, site: { approvalMode: "strict", trustMonthStarted: null } })).toBe(false);
  });
});

describe("scores", () => {
  it("bot readability reproduces the RichKey home baseline (191 of 846 words)", () => {
    expect(botReadability([{ rawWords: 191, renderedWords: 846 }])).toBeCloseTo(22.6, 1);
    expect(botReadability([{ rawWords: 2000, renderedWords: 846 }])).toBe(100);
    expect(botReadability([])).toBeNull();
  });
  it("site health counts only tested rules", () => {
    const r = siteHealth([
      { passed: true, tested: true },
      { passed: false, tested: true },
      { passed: true, tested: false },
    ]);
    expect(r).toEqual({ score: 50, passed: 1, tested: 2 });
  });
  it("share of voice ignores brand prompts", () => {
    expect(
      aiShareOfVoice([
        { isBrand: false, mentioned: false },
        { isBrand: false, mentioned: true },
        { isBrand: true, mentioned: true },
      ]),
    ).toBe(50);
  });
  it("citation share matches the client domain and subdomains", () => {
    expect(
      citationShare(
        [
          { citedUrls: ["https://www.richkey.ae/projects"] },
          { citedUrls: ["https://bayut.com/x"] },
          { citedUrls: [] },
        ],
        "richkey.ae",
      ),
    ).toBe(50);
  });
  it("priority sorts by score then green first", () => {
    const items = [
      { impact: 3, confidence: 1, effort: 3, tier: "amber" as const },
      { impact: 3, confidence: 1, effort: 3, tier: "green" as const },
      { impact: 5, confidence: 1, effort: 1, tier: "red" as const },
    ];
    expect(items.sort(comparePriority).map((i) => i.tier)).toEqual(["red", "green", "amber"]);
  });
});

describe("text", () => {
  it("removes dashes from generated text", () => {
    const out = stripDashes("Open 9\u20135 \u2014 call us");
    expect(hasDashes(out)).toBe(false);
    expect(out).toBe("Open 9 to 5, call us");
  });
  it("keeps card messages within 120 chars", () => {
    const msg = cardMessage("word ".repeat(60));
    expect(msg.length).toBeLessThanOrEqual(120);
    expect(msg.endsWith("\u2026")).toBe(true);
  });
  it("counts words", () => {
    expect(countWords("RichKey Properties, Dubai's best 500+ clients")).toBe(6);
  });
});

describe("metadata", () => {
  // Counts change whenever an agent or a rule is added, and a pinned number only ever catches that.
  // What must hold is that nothing is listed twice and nothing is listed without a name.
  it("names every agent, bot and rule exactly once", () => {
    for (const [label, names] of [
      ["agent", AGENTS.map((a) => a.name)],
      ["bot", BOTS.map((b) => b.key)],
      ["rule", ALL_RULES],
    ] as const) {
      expect(names.length, `no ${label}s are registered`).toBeGreaterThan(0);
      expect(names.filter((n) => !n || !n.trim()), `${label} with no name`).toEqual([]);
      expect(new Set(names).size, `duplicate ${label} names`).toBe(names.length);
    }
  });
});
