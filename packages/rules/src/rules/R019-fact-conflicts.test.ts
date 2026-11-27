import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R019 } from "./R019-fact-conflicts";

const URL = "https://studionord.example/";

describe("R019 fact conflicts", () => {
  it("finds the RichKey clients, developers and languages conflicts", async () => {
    const r = await R019.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const titles = r.findings.map((f) => f.titlePlain);
    expect(titles).toContain("Your site gives different numbers of clients: 1000+ and 500+");
    expect(titles).toContain("Your site gives different numbers of developers: 50+ and 20+");
    expect(titles).toContain("Your site gives different numbers of languages: 30+ and 20+");
  });

  it("flags a page number that differs from a confirmed fact", async () => {
    const html = healthyHtml({ body: "We have finished 120+ projects in Copenhagen." });
    const r = await R019.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html })]), {
        facts: [{ key: "projects_count", value: 150, confirmed: true }],
      }),
    );
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.evidence.snippets?.map((s) => s.text)).toContain("your confirmed facts");
  });

  it("passes when every page gives the same numbers", async () => {
    const html = healthyHtml({ body: "We have finished 120+ projects with 6+ designers." });
    const r = await R019.test(
      makeContext(
        makeCrawl(URL, [makePage({ url: URL, raw: html }), makePage({ url: `${URL}about`, raw: html })]),
        { facts: [{ key: "projects_count", value: 120, confirmed: true }] },
      ),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
