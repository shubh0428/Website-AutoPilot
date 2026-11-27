import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R010 } from "./R010-hreflang";

const URL = "https://studionord.example/";

describe("R010 hreflang", () => {
  it("flags RichKey: 30+ languages claimed with 0 hreflang", async () => {
    const r = await R010.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.evidence.numbers).toEqual({ claimedLanguages: 30, hreflangCount: 0 });
    expect(r.findings[0]?.evidence.urls).toEqual(["https://richkey.ae/"]);
  });

  it("flags a languages fact and missing html lang", async () => {
    const html = healthyHtml().replace('<html lang="en">', "<html>");
    const r = await R010.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html })]), {
        facts: [{ key: "languages", value: ["en", "da"], confirmed: true }],
      }),
    );
    expect(r.findings).toHaveLength(2);
    expect(r.findings[1]?.titlePlain).toMatch(/which language/);
  });

  it("passes a site that claims languages and has hreflang", async () => {
    const html = healthyHtml({
      body: "Our designers speak 3 languages.",
      head: `<link rel="alternate" hreflang="da" href="${URL}da/"><link rel="alternate" hreflang="en" href="${URL}">`,
    });
    expect(await R010.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html })])))).toMatchObject({
      tested: true,
      passed: true,
    });
  });

  it("passes a single language site and is untested with no pages", async () => {
    expect(
      await R010.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml() })]))),
    ).toMatchObject({ passed: true });
    expect(await R010.test(makeContext(makeCrawl(URL, [])))).toMatchObject({ tested: false });
  });
});
