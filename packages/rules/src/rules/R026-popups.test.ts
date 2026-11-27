import { describe, expect, it } from "vitest";
import { richkeyCrawl } from "../fixtures/richkey";
import { healthyHtml, makeContext, makeCrawl, makePage } from "../testing";
import { R026 } from "./R026-popups";

const URL = "https://studionord.example/";
const html = healthyHtml();

describe("R026 popups", () => {
  it("flags the RichKey callback popup covering 62% at 1.5 s", async () => {
    const r = await R026.test(makeContext(richkeyCrawl()));
    expect(r.passed).toBe(false);
    expect(r.findings[0]?.titlePlain).toBe(
      "A popup covers 62% of the screen 1.5 seconds after the page opens",
    );
    expect(r.findings[0]?.evidence.snippets?.[0]?.text).toBe("#callback-popup");
  });

  it("is untested without overlay data", async () => {
    const r = await R026.test(
      makeContext(makeCrawl(URL, [makePage({ url: URL, raw: html, rendered: html })])),
    );
    expect(r.tested).toBe(false);
  });

  it("passes small or late overlays", async () => {
    const page = makePage({
      url: URL,
      raw: html,
      rendered: html,
      renderedExtras: {
        overlays: [
          { selector: ".cookie-bar", coverage: 0.12, appearedAfterMs: 500 },
          { selector: "#newsletter", coverage: 0.5, appearedAfterMs: 30_000 },
        ],
      },
    });
    const r = await R026.test(makeContext(makeCrawl(URL, [page])));
    expect(r).toMatchObject({ tested: true, passed: true });
  });
});
