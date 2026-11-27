import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R029 } from "./R029-heavy-media";

const URL = "https://studionord.example/";

describe("R029 heavy media", () => {
  it("counts the RichKey oversized images, missing lazy loading and autoplay videos", async () => {
    const r = await R029.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    const home = r.findings.filter((f) => f.pageUrl === "https://richkey.ae/");
    expect(home).toHaveLength(3);
    expect(home[0]?.titlePlain).toMatch(/^61 of 80 images/);
    expect(home[1]?.titlePlain).toMatch(/^73 images .*\(0 of 80 lazy loaded\)/);
    expect(home[2]?.titlePlain).toMatch(/^2 videos/);
    expect(home[0]?.evidence.numbers).toMatchObject({ images: 80, oversized: 61, lazy: 0, heavyVideos: 2 });
  });

  it("passes right sized, lazy images and a poster video without preload", async () => {
    const body = `Projects</p>
<img src="/a.jpg" alt="A" data-natural-width="800" data-rendered-width="400" data-below-fold="false">
<img src="/b.jpg" alt="B" loading="lazy" data-natural-width="1200" data-rendered-width="600" data-below-fold="true">
<video src="/tour.mp4" poster="/tour.jpg" preload="none"></video><p>More`;
    const html = healthyHtml({ body });
    const r = await R029.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html, rendered: html })])),
    );
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
