import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R028 } from "./R028-legal-pages";

const URL = "https://studionord.example/";

describe("R028 legal pages", () => {
  it("flags the RichKey Disclaimer link that points to #", async () => {
    const r = await R028.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const titles = r.findings.map((f) => f.titlePlain);
    expect(titles).toContain('The "Disclaimer" link in your footer goes nowhere');
    expect(titles).not.toContain("Your home page has no link to a privacy policy");
  });

  it("flags a home page without privacy or terms links", async () => {
    const html = healthyHtml({ footer: '<a href="javascript:void(0)">Cookies</a>' });
    const r = await R028.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html })])));
    expect(r.findings.map((f) => f.titlePlain)).toEqual([
      'The "Cookies" link in your footer goes nowhere',
      "Your home page has no link to a privacy policy",
      "Your home page has no link to terms and conditions",
    ]);
  });

  it("passes a footer with real privacy and terms links", async () => {
    const r = await R028.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml() })])));
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
