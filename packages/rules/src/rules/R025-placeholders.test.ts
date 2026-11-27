import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R025 } from "./R025-placeholders";

const URL = "https://studionord.example/";

describe("R025 placeholders", () => {
  it("finds the RichKey template token, empty countdown and Swedish text", async () => {
    const r = await R025.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const titles = r.findings.map((f) => f.titlePlain);
    expect(titles.some((t) => t.includes("###PHONE###"))).toBe(true);
    expect(titles.some((t) => /00 min 00 sec/.test(t))).toBe(true);
    expect(titles).toContain("Text in Swedish appears on a page set to English");
    const swedish = r.findings.find((f) => f.titlePlain.includes("Swedish"));
    expect(swedish?.evidence.snippets?.[0]?.text).toBe("Tack för din förfrågan!");
    expect(swedish?.evidence.verified).toBe(false);
  });

  it("falls back to raw text when there is no render", async () => {
    const html = healthyHtml({ body: "Lorem ipsum dolor sit amet. Call {{ phone }} today." });
    const r = await R025.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html })])));
    expect(r.findings).toHaveLength(2);
  });

  it("passes a clean English page", async () => {
    const html = healthyHtml();
    const r = await R025.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html, rendered: html })])),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
