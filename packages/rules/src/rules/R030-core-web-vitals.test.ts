import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R030 } from "./R030-core-web-vitals";

const URL = "https://studionord.example/";
const html = healthyHtml();

describe("R030 core web vitals", () => {
  it("flags the RichKey LCP of 4.4 s as poor and estimated", async () => {
    const r = await R030.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({
      severity: "high",
      evidence: { numbers: { lcpMs: 4400 }, verified: false },
    });
  });

  it("flags layout shift and slow input", async () => {
    const page = makePage({
      url: URL,
      raw: html,
      rendered: html,
      renderedExtras: { lighthouse: { lcpMs: 3000, cls: 0.3, inpMs: 300 } },
    });
    const r = await R030.test(makeContext(makeCrawl(URL, [page])));
    expect(r.findings.map((f) => f.severity)).toEqual(["medium", "high", "medium"]);
  });

  it("is untested without Lighthouse data", async () => {
    const r = await R030.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html, rendered: html })])),
    );
    expect(r.tested).toBe(false);
  });

  it("passes good vitals", async () => {
    const page = makePage({
      url: URL,
      raw: html,
      rendered: html,
      renderedExtras: { lighthouse: { lcpMs: 1800, cls: 0.02, inpMs: 120 } },
    });
    const r = await R030.test(makeContext(makeCrawl(URL, [page])));
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
