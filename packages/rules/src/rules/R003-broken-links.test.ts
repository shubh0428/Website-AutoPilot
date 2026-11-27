import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { normUrl, R003 } from "./R003-broken-links";

const O = "https://studionord.example";

describe("R003 broken links", () => {
  it("flags RichKey: 9 blog articles showing page not found and /team 404", async () => {
    const r = await R003.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const urls = r.findings.map((f) => f.pageUrl);
    expect(urls).toContain("https://richkey.ae/team");
    for (let i = 1; i <= 9; i++) expect(urls).toContain(`https://richkey.ae/blogs/article-${i}`);
    expect(r.findings).toHaveLength(10);
    const blog = r.findings.find((f) => f.pageUrl === "https://richkey.ae/blogs/article-1");
    expect(blog?.severity).toBe("high"); // linked from the home page
    expect(blog?.evidence.urls).toContain("https://richkey.ae/");
    const team = r.findings.find((f) => f.pageUrl === "https://richkey.ae/team");
    expect(team?.evidence.numbers?.status).toBe(404);
  });

  it("groups a broken link target found from several pages", async () => {
    const crawl = makeCrawl(`${O}/`, [makePage({ url: `${O}/`, raw: healthyHtml() })], {
      brokenLinks: [
        { from: `${O}/`, to: `${O}/old`, status: 404, internal: true },
        { from: `${O}/about`, to: `${O}/old`, status: 404, internal: true },
        { from: `${O}/`, to: "https://other.example/x", status: 404, internal: false },
      ],
    });
    const r = await R003.test(makeContext(crawl));
    expect(r.findings).toHaveLength(2);
    expect(r.findings[0]?.evidence.numbers).toEqual({ status: 404, linkingPages: 2 });
    // The dead link to another website is its own finding whose evidence is only the external address,
    // so the fix goes to outbound link repair instead of a redirect.
    expect(r.findings[1]).toMatchObject({
      pageUrl: "https://other.example/x",
      evidence: { urls: ["https://other.example/x"] },
    });
  });

  it("passes a healthy site", async () => {
    const pages = ["/", "/projects", "/about"].map((p) => makePage({ url: `${O}${p}`, raw: healthyHtml() }));
    expect(await R003.test(makeContext(makeCrawl(`${O}/`, pages)))).toMatchObject({
      tested: true,
      passed: true,
    });
  });

  it("normalises URLs for comparison", () => {
    expect(normUrl("https://www.Example.com/a/")).toBe(normUrl("http://example.com/a"));
  });
});
