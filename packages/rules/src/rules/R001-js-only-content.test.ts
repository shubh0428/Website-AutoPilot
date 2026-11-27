import { describe, expect, it } from "vitest";
import { RICHKEY_BASELINE, richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R001 } from "./R001-js-only-content";

const URL = "https://studionord.example/";

describe("R001 content only after JavaScript", () => {
  it("flags the RichKey home: 191 raw words vs 846 rendered", async () => {
    const r = await R001.test(makeContext(richkeyCrawl()));
    expect(r.tested).toBe(true);
    expect(r.passed).toBe(false);
    const home = r.findings.find((f) => f.pageUrl === "https://richkey.ae/");
    expect(home?.severity).toBe("critical");
    expect(home?.evidence.numbers).toMatchObject({
      rawWords: RICHKEY_BASELINE.rawHomeWords,
      renderedWords: RICHKEY_BASELINE.renderedHomeWords,
    });
    expect(home?.evidence.numbers?.ratio).toBeLessThan(0.4);
    expect(home?.evidence.verified).toBe(true);
  });

  it("flags a page whose rendered heading and prices are absent for bots", async () => {
    const raw = healthyHtml({ h1: "Welcome" });
    const rendered = healthyHtml({
      h1: "Interior design from EUR 4,000",
      body: "Fixed fee design from EUR 4,000 per room, with a site visit, a plan and a shopping list for every room we touch.",
    });
    const page = makePage({ url: URL, raw, rendered, bots: { googlebot: raw, gptbot: raw } });
    const r = await R001.test(makeContext(makeCrawl(URL, [page])));
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.severity).toBe("medium");
    expect(
      r.findings[0]?.evidence.snippets?.some(
        (s) => s.label === "Missing for bots" && s.text.includes("EUR 4,000"),
      ),
    ).toBe(true);
  });

  it("passes when bots get the same page as people", async () => {
    const html = healthyHtml();
    const page = makePage({ url: URL, raw: html, rendered: html, bots: { googlebot: html, gptbot: html } });
    const r = await R001.test(makeContext(makeCrawl(URL, [page])));
    expect(r).toMatchObject({ tested: true, passed: true, findings: [] });
  });

  it("is untested without a rendered capture", async () => {
    const r = await R001.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml() })])));
    expect(r).toMatchObject({ tested: false, passed: false });
  });
});
