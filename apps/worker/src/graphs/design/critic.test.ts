import { describe, expect, it } from "vitest";
import type { BrandKit, DesignDirection } from "@autopilot/design-brain";
import { CRITIC_THRESHOLD, findAiTells, findBrandBreaches, scoreOption } from "./critic";

const direction: DesignDirection = {
  id: "calm_luxury",
  name: "Calm Luxury",
  summary: "Quiet confidence.",
  typePairing: "One serif, one sans.",
  colourApproach: "Near neutral.",
  spacingDensity: "Generous.",
  imageTreatment: "Real photography.",
  dials: { variance: 3, motion: 2, density: 2 },
  allowedPatternFamilies: ["fade_reveal"],
  bannedTells: ["Purple to blue gradients"],
};

const kit: BrandKit = {
  siteId: "s1",
  logoPaths: [],
  colourTokens: { primary: "#1f3d2b", accent: "#c08a3e" },
  fonts: { heading: "Canela", body: "Graphik" },
  toneOfVoice: "Plain and warm.",
  imageryRules: [],
  motionLevel: 0,
  dos: [],
  donts: [],
  approved: true,
};

describe("findAiTells", () => {
  it("catches the purple to blue gradient that generated pages reach for", () => {
    const css = "h1 { background: linear-gradient(90deg, #8b5cf6, #3b82f6); }";
    expect(findAiTells("", css)).toContain("A purple to blue gradient");
  });

  it("catches gradient text on a heading", () => {
    const css = "h1 { background: linear-gradient(to right, red, orange); background-clip: text; }";
    expect(findAiTells("", css)).toContain("Gradient text on a heading");
  });

  it("catches one geometric sans doing every job", () => {
    const css = "h1 { font-family: Inter, sans-serif; } p { font-family: Inter, sans-serif; }";
    expect(findAiTells("", css)).toContain("Inter used for everything, heading and body alike");
  });

  it("does not complain when Inter is only part of the type system", () => {
    const css = "h1 { font-family: Canela, serif; } p { font-family: Inter, sans-serif; }";
    expect(findAiTells("", css)).not.toContain("Inter used for everything, heading and body alike");
  });

  it("catches cards nested inside cards", () => {
    const html = `<div class="card"><div class="card inner">hello</div></div>`;
    expect(findAiTells(html, "")).toContain("Cards nested inside cards");
  });

  it("catches emoji used as bullet points", () => {
    expect(findAiTells("<ul><li>\u{1F680} Fast delivery</li></ul>", "")).toContain(
      "Emoji used as bullet points",
    );
  });

  it("catches generic marketing copy", () => {
    const tells = findAiTells("<h1>Elevate your brand today</h1>", "");
    expect(tells.some((t) => t.includes("elevate your brand"))).toBe(true);
  });

  it("stays quiet on a page that has none of them", () => {
    const html = "<h1>Interior design in Noida</h1><p>We finished 40 homes last year.</p>";
    const css = "h1 { font-family: Canela, serif; } p { font-family: Graphik, sans-serif; }";
    expect(findAiTells(html, css)).toEqual([]);
  });
});

describe("findBrandBreaches", () => {
  it("catches a colour that is not in the brand kit", () => {
    const breaches = findBrandBreaches("a { color: #ff00ff; }", kit);
    expect(breaches).toContain("Colour #ff00ff is not in the brand kit");
  });

  it("allows the brand kit's own colours", () => {
    expect(findBrandBreaches("a { color: #1f3d2b; }", kit)).toEqual([]);
  });

  it("allows a lighter version of a brand colour, which is what a designer actually uses", () => {
    // #e0753f is the brand accent #c08a3e lightened. Rejecting this threw away three good pages.
    expect(findBrandBreaches("a { background: #e0753f; }", kit)).toEqual([]);
  });

  it("allows a warm off white, which is a tint and not a new colour", () => {
    expect(findBrandBreaches(".panel { background: #d9d2c9; }", kit)).toEqual([]);
  });

  it("still catches a colour from outside the palette entirely", () => {
    expect(findBrandBreaches("a { color: #3b82f6; }", kit).join(" ")).toContain("#3b82f6");
  });

  it("catches a font that is not in the brand kit", () => {
    const breaches = findBrandBreaches('h1 { font-family: "Comic Sans MS", sans-serif; }', kit);
    expect(breaches.some((b) => b.includes("Comic Sans MS"))).toBe(true);
  });

  it("allows the brand kit's own fonts and the generic fallbacks", () => {
    expect(findBrandBreaches("h1 { font-family: Canela, serif; }", kit)).toEqual([]);
  });

  it("has nothing to say when there is no brand kit yet", () => {
    expect(findBrandBreaches("a { color: #ff00ff; }", null)).toEqual([]);
  });
});

describe("scoreOption", () => {
  const goodHtml = "<h1>Interior design in Noida</h1><p>We finished 40 homes last year.</p>";
  const goodCss = "h1 { font-family: Canela, serif; color: #1f3d2b; }";

  it("passes a clean design", () => {
    const verdict = scoreOption(goodHtml, goodCss, direction, kit);
    expect(verdict.passed).toBe(true);
    expect(verdict.tellsFound).toEqual([]);
    expect(verdict.overall).toBeGreaterThanOrEqual(CRITIC_THRESHOLD);
  });

  it("fails a design carrying several machine made giveaways", () => {
    const html = `<div class="card"><div class="card">Elevate your brand</div></div>`;
    const css =
      "h1 { background: linear-gradient(90deg, #8b5cf6, #3b82f6); font-family: Inter; } p { font-family: Inter; }";
    const verdict = scoreOption(html, css, direction, kit);
    expect(verdict.passed).toBe(false);
    expect(verdict.tellsFound.length).toBeGreaterThanOrEqual(3);
  });

  it("refuses a brand breach however high the other scores are", () => {
    const verdict = scoreOption(goodHtml, "h1 { color: #ff00ff; }", direction, kit, {
      hierarchy: 10,
      typography: 10,
      spacing: 10,
      motionTaste: 10,
      brandFit: 10,
    });
    expect(verdict.passed).toBe(false);
    expect(verdict.reasons.join(" ")).toContain("Outside the brand kit");
  });

  it("drops the originality score once for each giveaway found", () => {
    const clean = scoreOption(goodHtml, goodCss, direction, kit);
    const oneTell = scoreOption("<ul><li>\u{1F680} Fast</li></ul>", goodCss, direction, kit);
    expect(oneTell.scores.originality).toBe(clean.scores.originality - 2);
  });
});
