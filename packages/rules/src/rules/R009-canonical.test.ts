import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R009 } from "./R009-canonical";

const O = "https://studionord.example";
const withCanonical = (canonical: string | null, title?: string) =>
  healthyHtml({ title }).replace(
    '<link rel="canonical" href="https://studionord.example/">',
    canonical ? `<link rel="canonical" href="${canonical}">` : "",
  );

describe("R009 canonical", () => {
  it("flags RichKey pages without a canonical", async () => {
    const r = await R009.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.evidence.urls).toContain("https://richkey.ae/");
  });

  it("flags cross domain, broken target and copies with different content", async () => {
    const pages = [
      makePage({ url: `${O}/`, raw: withCanonical(`${O}/`) }),
      makePage({ url: `${O}/a`, raw: withCanonical("https://other.example/a") }),
      makePage({ url: `${O}/b`, raw: withCanonical(`${O}/gone`) }),
      makePage({ url: `${O}/gone`, raw: withCanonical(null), status: 404 }),
      makePage({
        url: `${O}/c`,
        raw: withCanonical(`${O}/`, "Office design projects in Copenhagen by Studio Nord"),
      }),
    ];
    const r = await R009.test(makeContext(makeCrawl(`${O}/`, pages)));
    expect(r.findings.find((f) => f.pageUrl === `${O}/a`)?.titlePlain).toMatch(/another website/);
    expect(r.findings.find((f) => f.pageUrl === `${O}/b`)?.evidence.numbers).toEqual({ targetStatus: 404 });
    expect(r.findings.find((f) => f.pageUrl === `${O}/c`)?.evidence.verified).toBe(false);
  });

  it("passes self referencing canonicals", async () => {
    const pages = ["/", "/projects"].map((p) =>
      makePage({ url: `${O}${p}`, raw: withCanonical(`${O}${p}`) }),
    );
    expect(await R009.test(makeContext(makeCrawl(`${O}/`, pages)))).toMatchObject({
      tested: true,
      passed: true,
    });
  });
});
