import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R027 } from "./R027-contrast";

const URL = "https://studionord.example/";
const html = healthyHtml();

describe("R027 contrast", () => {
  it("flags the RichKey color contrast failures", async () => {
    const r = await R027.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.evidence.numbers?.elements).toBe(14);
    expect(r.findings[0]?.severity).toBe("medium");
  });

  it("is untested without accessibility data", async () => {
    const r = await R027.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html, rendered: html })])),
    );
    expect(r.tested).toBe(false);
  });

  it("passes when the check finds no contrast problems", async () => {
    const page = makePage({
      url: URL,
      raw: html,
      rendered: html,
      renderedExtras: {
        axeViolations: [
          { id: "image-alt", impact: "critical", nodes: 2, help: "Images must have alternate text" },
        ],
      },
    });
    const r = await R027.test(makeContext(makeCrawl(URL, [page])));
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
