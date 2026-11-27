import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R014 } from "./R014-image-alt";

const URL = "https://studionord.example/";
const run = (imgs: string) =>
  R014.test(makeContext(makeCrawl(URL, [makePage({ url: URL, raw: healthyHtml({ body: imgs }) })])));

describe("R014 image alt", () => {
  it("flags RichKey home images without alt", async () => {
    const r = await R014.test(makeContext(richkeyCrawl()));
    const home = r.findings.find((f) => f.pageUrl === "https://richkey.ae/");
    expect(home?.evidence.numbers).toMatchObject({ missingAlt: 20, totalImages: 80 });
    expect(home?.severity).toBe("medium");
  });

  it("flags missing alt and file name alt, accepts decorative images", async () => {
    const r = await run(
      `<img src="/a.jpg"><img src="/b.jpg" alt="b.jpg"><img src="/c.jpg" alt="IMG_1234"><img src="/d.jpg" alt=""><img src="/e.jpg" role="presentation">`,
    );
    expect(r.findings[0]?.evidence.numbers).toEqual({ missingAlt: 1, fileNameAlt: 2, totalImages: 5 });
    expect(r.findings[0]?.severity).toBe("low");
  });

  it("passes described images", async () => {
    expect(await run(`<img src="/a.jpg" alt="Nyhavn living room with oak floor">`)).toMatchObject({
      tested: true,
      passed: true,
    });
  });
});
