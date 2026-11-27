import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { looksCut, R011 } from "./R011-titles-descriptions";

const O = "https://studionord.example";

describe("R011 titles and descriptions", () => {
  it("flags the RichKey description cut mid word and the shared title", async () => {
    const r = await R011.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const cut = r.findings.filter((f) => /middle of a word/.test(f.titlePlain));
    expect(cut.some((f) => f.evidence.snippets?.[0]?.text.endsWith("distingui."))).toBe(true);
    expect(cut.every((f) => f.evidence.verified === false)).toBe(true);
    expect(cut.some((f) => f.evidence.urls.includes("https://richkey.ae/"))).toBe(true);
    expect(r.findings.some((f) => /share the same title/.test(f.titlePlain))).toBe(true);
  });

  it("detects cut descriptions with a documented heuristic", () => {
    expect(looksCut("Showcasing Dubai's most distingui.", "")).toBe(true);
    expect(looksCut("We build calm homes for busy famil.", "families love our homes")).toBe(true);
    expect(looksCut("Read more about our work...", "")).toBe(true);
    expect(looksCut("We design calm homes in Copenhagen.", "homes in copenhagen")).toBe(false);
    expect(looksCut("See prices and how we work.", "")).toBe(false);
  });

  it("flags missing, short and duplicate tags", async () => {
    const pages = [
      makePage({ url: `${O}/`, raw: "<html><head></head><body><h1>Hi</h1></body></html>" }),
      makePage({ url: `${O}/a`, raw: healthyHtml({ title: "Short", description: "Too short." }) }),
      makePage({ url: `${O}/b`, raw: healthyHtml({ title: "Short", description: "Too short." }) }),
    ];
    const r = await R011.test(makeContext(makeCrawl(`${O}/`, pages)));
    const titles = r.findings.map((f) => f.titlePlain);
    expect(titles.some((t) => /no title/.test(t))).toBe(true);
    expect(titles.some((t) => /no search result description/.test(t))).toBe(true);
    expect(titles.some((t) => /2 pages share the same title/.test(t))).toBe(true);
    expect(titles.some((t) => /title that is too short \(5 characters\)/.test(t))).toBe(true);
  });

  it("passes unique tags of the right length", async () => {
    const pages = [
      makePage({ url: `${O}/`, raw: healthyHtml() }),
      makePage({
        url: `${O}/projects`,
        raw: healthyHtml({
          title: "Interior design projects in Copenhagen",
          description:
            "Homes, offices and townhouses we designed in Copenhagen, with photos, budgets and what each client asked for.",
        }),
      }),
    ];
    expect(await R011.test(makeContext(makeCrawl(`${O}/`, pages)))).toMatchObject({
      tested: true,
      passed: true,
    });
  });
});
