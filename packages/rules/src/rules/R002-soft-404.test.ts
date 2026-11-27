import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R002 } from "./R002-soft-404";

const URL = "https://studionord.example/";
const page = () => makePage({ url: URL, raw: healthyHtml() });

describe("R002 soft 404", () => {
  it("flags RichKey: random paths answer 200", async () => {
    const r = await R002.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0]?.evidence.numbers).toEqual({ probes: 2, answeredOk: 2 });
    expect(r.findings[0]?.evidence.verified).toBe(true);
  });

  it("passes when missing pages answer 404", async () => {
    const crawl = makeCrawl(URL, [page()], {
      notFoundProbes: [{ url: `${URL}nope-123`, status: 404, wordCount: 10, title: "Not found" }],
    });
    expect(await R002.test(makeContext(crawl))).toMatchObject({ tested: true, passed: true });
  });

  it("is untested without probes", async () => {
    expect(await R002.test(makeContext(makeCrawl(URL, [page()])))).toMatchObject({ tested: false });
  });
});
