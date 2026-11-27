import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R015 } from "./R015-schema-missing";

const O = "https://studionord.example";
const ld = (o: object) =>
  `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...o })}</script>`;

describe("R015 schema missing", () => {
  it("flags RichKey home: Organization only while an address is shown", async () => {
    const r = await R015.test(makeContext(richkeyCrawl()));
    const home = r.findings.find((f) => f.pageUrl === "https://richkey.ae/");
    expect(home?.titlePlain).toMatch(/address or phone number/);
    expect(home?.evidence.snippets?.[0]?.text).toContain("Organization");
  });

  it("flags a home without business schema, a blog without Article and an FAQ without FAQPage", async () => {
    const pages = [
      makePage({ url: `${O}/`, raw: healthyHtml() }),
      makePage({ url: `${O}/blog/a`, raw: healthyHtml(), pageType: "blog" }),
      makePage({
        url: `${O}/faq`,
        raw: healthyHtml({
          body: "</p><h2>How much does it cost?</h2><p>From 4000.</p><h2>How long does it take?</h2><p>",
        }),
      }),
    ];
    const r = await R015.test(makeContext(makeCrawl(`${O}/`, pages)));
    expect(r.findings.find((f) => f.pageUrl === `${O}/`)?.severity).toBe("high");
    expect(r.findings.find((f) => f.pageUrl === `${O}/blog/a`)?.titlePlain).toMatch(/article/);
    expect(r.findings.find((f) => f.pageUrl === `${O}/faq`)?.severity).toBe("low");
  });

  it("passes the right types per page", async () => {
    const pages = [
      makePage({
        url: `${O}/`,
        raw: healthyHtml({ head: ld({ "@type": "LocalBusiness", name: "Studio Nord" }) }),
      }),
      makePage({
        url: `${O}/projects/nyhavn`,
        pageType: "project",
        raw: healthyHtml({ head: ld({ "@type": "Product", name: "Nyhavn" }) }),
      }),
      makePage({
        url: `${O}/blog/a`,
        pageType: "blog",
        raw: healthyHtml({ head: ld({ "@type": "BlogPosting", headline: "A" }) }),
      }),
    ];
    expect(await R015.test(makeContext(makeCrawl(`${O}/`, pages)))).toMatchObject({
      tested: true,
      passed: true,
    });
  });
});
