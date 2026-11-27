import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R013 } from "./R013-thin-content";

const O = "https://studionord.example";
const words = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");

describe("R013 thin, duplicate or stale content", () => {
  it("flags RichKey thin pages", async () => {
    const r = await R013.test(makeContext(richkeyCrawl()));
    const thin = r.findings.find((f) => /very little text/.test(f.titlePlain));
    expect(thin?.evidence.urls).toContain("https://richkey.ae/about");
    expect(thin?.evidence.verified).toBe(false);
  });

  it("flags near duplicate pages", async () => {
    const body = words(400, "w");
    const pages = [
      makePage({ url: `${O}/`, raw: healthyHtml({ body: words(400, "h") }) }),
      makePage({ url: `${O}/a`, raw: healthyHtml({ body }) }),
      makePage({ url: `${O}/b`, raw: healthyHtml({ body: `${body} extra` }) }),
    ];
    const r = await R013.test(makeContext(makeCrawl(`${O}/`, pages)));
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.evidence.urls).toEqual([`${O}/a`, `${O}/b`]);
    expect(r.findings[0]?.evidence.verified).toBe(false);
  });

  it("flags stale pages", async () => {
    const schema = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"BlogPosting","headline":"x","dateModified":"2024-01-10"}</script>`;
    const page = makePage({ url: `${O}/blog/a`, raw: healthyHtml({ head: schema, body: words(320, "a") }) });
    const r = await R013.test(makeContext(makeCrawl(`${O}/`, [page])));
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.titlePlain).toMatch(/more than a year/);
  });

  it("passes long, distinct pages and skips legal pages", async () => {
    const pages = [
      makePage({ url: `${O}/`, raw: healthyHtml({ body: words(320, "a") }) }),
      makePage({ url: `${O}/projects`, raw: healthyHtml({ body: words(320, "b") }) }),
      makePage({ url: `${O}/privacy`, raw: healthyHtml() }),
    ];
    expect(await R013.test(makeContext(makeCrawl(`${O}/`, pages)))).toMatchObject({
      tested: true,
      passed: true,
    });
  });
});
