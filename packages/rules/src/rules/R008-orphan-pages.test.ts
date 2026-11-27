import { describe, expect, it } from "vitest";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R008 } from "./R008-orphan-pages";

const O = "https://studionord.example";

describe("R008 orphan pages", () => {
  it("flags pages with no inbound links or deep in the site", async () => {
    const pages = [
      makePage({ url: `${O}/`, raw: healthyHtml(), inbound: 0 }),
      makePage({ url: `${O}/lonely`, raw: healthyHtml(), inbound: 0 }),
      makePage({ url: `${O}/a/b/c/d`, raw: healthyHtml(), depth: 5, inbound: 4 }),
    ];
    const r = await R008.test(makeContext(makeCrawl(`${O}/`, pages)));
    expect(r.findings.map((f) => f.pageUrl)).toEqual([`${O}/lonely`, `${O}/a/b/c/d`]);
    expect(r.findings[0]?.severity).toBe("medium");
    expect(r.findings[1]?.evidence.numbers).toEqual({ inboundLinks: 4, clickDepth: 5 });
  });

  it("passes a well linked site", async () => {
    const pages = ["/", "/projects", "/about"].map((p) =>
      makePage({ url: `${O}${p}`, raw: healthyHtml(), inbound: 3 }),
    );
    expect(await R008.test(makeContext(makeCrawl(`${O}/`, pages)))).toMatchObject({
      tested: true,
      passed: true,
    });
  });
});
