import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R031 } from "./R031-private-paths";

const URL = "https://studionord.example/";

describe("R031 private paths", () => {
  it("reports RichKey /admin/leads in the sitemap and llms.txt", async () => {
    const r = await R031.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]).toMatchObject({
      severity: "critical",
      titlePlain: "A private admin page (/admin/leads) is listed publicly in your sitemap and llms.txt",
      evidence: { urls: ["https://richkey.ae/admin/leads"], verified: true },
    });
  });

  it("reports private paths in robots.txt and footer links", async () => {
    const html = healthyHtml({
      footer:
        '<a href="/privacy">Privacy</a> <a href="/terms">Terms</a> <a href="/dashboard">Staff login</a>',
    });
    const crawl = makeCrawl(URL, [makePage({ url: URL, raw: html })], {
      robotsTxt: {
        url: `${URL}robots.txt`,
        status: 200,
        body: "User-agent: *\nDisallow: /wp-admin/*\nAllow: /\n",
      },
    });
    const r = await R031.test(makeContext(crawl));
    expect(r.findings.map((f) => f.titlePlain)).toEqual([
      "A private admin page (/wp-admin/) is listed publicly in your robots.txt",
      "A private admin page (/dashboard) is listed publicly in your footer",
    ]);
  });

  it("passes when only public paths are listed", async () => {
    const crawl = makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml() })], {
      sitemap: {
        sources: [`${URL}sitemap.xml`],
        status: 200,
        urls: [{ loc: URL }, { loc: `${URL}projects` }],
      },
      llmsTxt: { url: `${URL}llms.txt`, status: 200, body: `# Studio Nord\n- [Projects](${URL}projects)\n` },
      robotsTxt: { url: `${URL}robots.txt`, status: 200, body: "User-agent: *\nAllow: /\n" },
    });
    const r = await R031.test(makeContext(crawl));
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
