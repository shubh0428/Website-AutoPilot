import { describe, expect, it } from "vitest";
import { RICHKEY_BASELINE, richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R012 } from "./R012-headings";

const O = "https://studionord.example";

describe("R012 headings", () => {
  it("flags the RichKey home: rendered H1 count 0", async () => {
    const r = await R012.test(makeContext(richkeyCrawl()));
    const home = r.findings.find((f) => f.pageUrl === "https://richkey.ae/");
    expect(home?.evidence.numbers).toEqual({ h1Count: RICHKEY_BASELINE.renderedHomeH1Count });
    expect(home?.severity).toBe("high");
  });

  it("flags two H1s and a skipped level", async () => {
    const html = healthyHtml({ body: "</p><h1>Second</h1><h4>Deep</h4><p>" });
    const r = await R012.test(makeContext(makeCrawl(`${O}/`, [makePage({ url: `${O}/`, raw: html })])));
    expect(r.findings.map((f) => f.titlePlain)).toEqual([
      "This page has 2 main headings, which blurs what the page is about.",
      "The headings on this page skip a level, which confuses screen readers and search engines.",
    ]);
    expect(r.findings[1]?.evidence.numbers).toEqual({ from: 1, to: 4 });
  });

  it("passes one H1 with ordered headings", async () => {
    const r = await R012.test(
      makeContext(makeCrawl(`${O}/`, [makePage({ url: `${O}/`, raw: healthyHtml() })])),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
