import { describe, expect, it } from "vitest";
import { RICHKEY_BASELINE, richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R006 } from "./R006-sitemap";

const O = "https://studionord.example";
const page = (p: string) =>
  makePage({
    url: `${O}${p}`,
    raw: healthyHtml({ head: "" }).replace('href="https://studionord.example/"', `href="${O}${p}"`),
  });

describe("R006 sitemap", () => {
  it("flags RichKey: /admin/leads listed, no lastmod, /team listed while broken", async () => {
    const r = await R006.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const priv = r.findings.find((f) => f.severity === "critical");
    expect(priv?.evidence.urls).toContain("https://richkey.ae/sitemap.xml");
    expect(priv?.evidence.urls.some((u) => u.endsWith(RICHKEY_BASELINE.adminInSitemap))).toBe(true);
    expect(r.findings.some((f) => /do not say when they last changed/.test(f.titlePlain))).toBe(true);
    expect(r.findings.find((f) => /show an error/.test(f.titlePlain))?.evidence.urls).toContain(
      "https://richkey.ae/team",
    );
  });

  it("flags a missing sitemap and pages left out", async () => {
    const pages = [page("/"), page("/projects")];
    const none = await R006.test(
      makeContext(
        makeCrawl(`${O}/`, pages, { sitemap: { sources: [`${O}/sitemap.xml`], status: 404, urls: [] } }),
      ),
    );
    expect(none.findings[0]?.severity).toBe("high");
    const partial = await R006.test(
      makeContext(
        makeCrawl(`${O}/`, pages, {
          sitemap: {
            sources: [`${O}/sitemap.xml`],
            status: 200,
            urls: [{ loc: `${O}/`, lastmod: "2026-11-01" }],
          },
        }),
      ),
    );
    expect(partial.findings[0]?.evidence.urls).toContain(`${O}/projects`);
  });

  it("passes a complete sitemap with lastmod and no private URLs", async () => {
    const crawl = makeCrawl(`${O}/`, [page("/"), page("/projects")], {
      sitemap: {
        sources: [`${O}/sitemap.xml`],
        status: 200,
        urls: [
          { loc: `${O}/`, lastmod: "2026-11-01" },
          { loc: `${O}/projects`, lastmod: "2026-10-01" },
        ],
      },
    });
    expect(await R006.test(makeContext(crawl))).toMatchObject({ tested: true, passed: true });
  });
});
