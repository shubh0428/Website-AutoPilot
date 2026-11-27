import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R017 } from "./R017-fact-blocks";

const URL = "https://studionord.example/";

describe("R017 fact blocks", () => {
  it("flags RichKey: prices and handover dates exist only after JavaScript", async () => {
    const r = await R017.test(makeContext(richkeyCrawl()));
    expect(r.tested).toBe(true);
    expect(r.passed).toBe(false);
    const home = r.findings.find((f) => f.pageUrl === "https://richkey.ae/");
    expect(home?.severity).toBe("high");
    expect(home?.evidence.snippets?.map((s) => s.text)).toContain("AED 2,400,000");
  });

  it("flags facts that are in the raw HTML but only in running text", async () => {
    const html = healthyHtml({ body: "Full renovation from DKK 450,000, finished by Q2 2027." });
    const r = await R017.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html, rendered: html })])),
    );
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.severity).toBe("medium");
  });

  it("passes when facts sit in a table in the raw HTML", async () => {
    const html = healthyHtml({
      body: "Our prices</p><table><tr><th>Full renovation</th><td>DKK 450,000</td></tr><tr><th>Handover</th><td>Q2 2027</td></tr></table><p>Ask us.",
    });
    const r = await R017.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html, rendered: html })])),
    );
    expect(r).toMatchObject({ tested: true, passed: true, findings: [] });
  });

  it("is untested when no page has fact like content", async () => {
    const r = await R017.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml() })])));
    expect(r.tested).toBe(false);
  });
});
