import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R018 } from "./R018-llms-txt";

const URL = "https://studionord.example/";
const page = () => makePage({ url: URL, raw: healthyHtml() });

describe("R018 llms.txt", () => {
  it("flags RichKey: llms.txt lists /admin/leads and has no facts", async () => {
    const r = await R018.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const priv = r.findings.find((f) => f.severity === "critical");
    expect(priv?.evidence.snippets?.[0]?.text).toBe("https://richkey.ae/admin/leads");
    expect(r.findings.some((f) => /no key facts/.test(f.titlePlain))).toBe(true);
  });

  it("flags a missing llms.txt", async () => {
    const missing = await R018.test(makeContext(makeCrawl(URL, [page()])));
    expect(missing.findings[0]?.titlePlain).toMatch(/no llms\.txt/);
    const notFound = await R018.test(
      makeContext(makeCrawl(URL, [page()], { llmsTxt: { url: `${URL}llms.txt`, status: 404, body: "" } })),
    );
    expect(notFound.passed).toBe(false);
  });

  it("passes a useful llms.txt with public links and facts", async () => {
    const body = `# Studio Nord
> Interior design studio in Copenhagen.

## Key facts
- Founded 2015, six designers, more than 120 projects
- Phone +45 33 12 34 56

## Pages
- [Projects](${URL}projects)
`;
    const r = await R018.test(
      makeContext(makeCrawl(URL, [page()], { llmsTxt: { url: `${URL}llms.txt`, status: 200, body } })),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
