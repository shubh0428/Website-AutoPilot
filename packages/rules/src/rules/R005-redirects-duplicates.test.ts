import { describe, expect, it } from "vitest";
import type { CrawlResult } from "@autopilot/core";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R005 } from "./R005-redirects-duplicates";

const FINAL = "https://www.studionord.example/";
const ctxWith = (hostVariants: CrawlResult["hostVariants"]) =>
  makeContext(makeCrawl(FINAL, [makePage({ url: FINAL, raw: healthyHtml() })], { hostVariants }));

const good: NonNullable<CrawlResult["hostVariants"]> = [
  {
    requested: "http://studionord.example/",
    chain: [
      { url: "http://studionord.example/", status: 301 },
      { url: FINAL, status: 200 },
    ],
  },
  {
    requested: "https://studionord.example/",
    chain: [
      { url: "https://studionord.example/", status: 301 },
      { url: FINAL, status: 200 },
    ],
  },
  {
    requested: "http://www.studionord.example/",
    chain: [
      { url: "http://www.studionord.example/", status: 301 },
      { url: FINAL, status: 200 },
    ],
  },
  { requested: FINAL, chain: [{ url: FINAL, status: 200 }] },
];

describe("R005 redirects and duplicates", () => {
  it("passes when every variant reaches one address in one permanent redirect", async () => {
    expect(await R005.test(ctxWith(good))).toMatchObject({ tested: true, passed: true });
  });

  it("flags chains, temporary redirects and split addresses", async () => {
    const r = await R005.test(
      ctxWith([
        {
          requested: "http://studionord.example/",
          chain: [
            { url: "http://studionord.example/", status: 301 },
            { url: "https://studionord.example/", status: 302 },
            { url: FINAL, status: 200 },
          ],
        },
        {
          requested: "https://studionord.example/",
          chain: [{ url: "https://studionord.example/", status: 200 }],
        },
      ]),
    );
    expect(r.passed).toBe(false);
    expect(r.findings.some((f) => /2 redirects/.test(f.titlePlain))).toBe(true);
    expect(r.findings.some((f) => /temporary redirect/.test(f.titlePlain))).toBe(true);
    expect(r.findings.some((f) => /2 different addresses/.test(f.titlePlain))).toBe(true);
  });

  it("flags a variant that ends in an error", async () => {
    const r = await R005.test(
      ctxWith([
        {
          requested: "http://studionord.example/",
          chain: [{ url: "http://studionord.example/", status: 503 }],
        },
      ]),
    );
    expect(r.findings[0]?.severity).toBe("high");
  });

  it("is untested without host variants", async () => {
    expect(await R005.test(ctxWith(undefined))).toMatchObject({ tested: false });
  });
});
