import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R016 } from "./R016-schema-invalid";

const URL = "https://studionord.example/";
const run = (head: string) =>
  R016.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml({ head }) })])));
const script = (body: string) => `<script type="application/ld+json">${body}</script>`;

describe("R016 schema invalid", () => {
  it("flags unreadable JSON-LD as high", async () => {
    const r = await run(script(`{"@context":"https://schema.org","@type":"Organization",`));
    expect(r.findings[0]?.severity).toBe("high");
    expect(r.findings[0]?.evidence.numbers?.unreadableBlocks).toBe(1);
  });

  it("flags missing required fields, including nested ones", async () => {
    const r = await run(
      script(
        JSON.stringify({
          "@context": "https://schema.org",
          "@type": "Product",
          name: "Sofa",
          aggregateRating: { "@type": "AggregateRating", reviewCount: 3 },
        }),
      ) + script(JSON.stringify({ "@context": "https://schema.org", "@type": "BreadcrumbList" })),
    );
    const problems = r.findings[0]?.evidence.snippets?.map((s) => s.text) ?? [];
    expect(problems).toContain("BreadcrumbList has no items");
    expect(problems).toContain("AggregateRating has no rating value");
    expect(r.findings[0]?.severity).toBe("medium");
  });

  it("flags a block without @context or @type", async () => {
    const r = await run(script(JSON.stringify({ name: "Studio Nord" })));
    const problems = r.findings[0]?.evidence.snippets?.map((s) => s.text) ?? [];
    expect(problems).toEqual(["block has no @context", "block has no @type"]);
  });

  it("passes valid RichKey schema and is untested without schema", async () => {
    expect(await R016.test(makeContext(richkeyCrawl()))).toMatchObject({ tested: true, passed: true });
    expect(await run("")).toMatchObject({ tested: false });
  });
});
