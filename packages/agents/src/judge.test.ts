import { describe, expect, it } from "vitest";
import { healthyHtml, makePage } from "@autopilot/rules/testing";
import { judge } from "./judge";

const URL = "https://studionord.example/";
const before = makePage({ url: URL, raw: healthyHtml(), rendered: healthyHtml() });

describe("Judge", () => {
  it("passes a harmless change", async () => {
    const after = makePage({
      url: URL,
      raw: healthyHtml({ title: "Studio Nord, calm interior design in Copenhagen" }),
      rendered: healthyHtml(),
    });
    const r = await judge({
      siteUrl: URL,
      pairs: [{ path: "/", before, after }],
      speed: { beforeLcpMs: 1800, afterLcpMs: 1850 },
    });
    expect(r.passed, r.summaryPlain).toBe(true);
  });

  it("catches a deliberately bad change: noindex and a removed heading", async () => {
    const bad = healthyHtml({ head: '<meta name="robots" content="noindex">' }).replace(/<h1>.*?<\/h1>/, "");
    const after = makePage({ url: URL, raw: bad, rendered: bad });
    const r = await judge({ siteUrl: URL, pairs: [{ path: "/", before, after }] });
    expect(r.passed).toBe(false);
    expect(r.checks.find((c) => c.name.startsWith("Still indexable"))?.passed).toBe(false);
    expect(r.checks.find((c) => c.name.startsWith("One main heading"))?.passed).toBe(false);
    expect(r.summaryPlain).toMatch(/noindex/);
  });

  it("blocks robots.txt that shuts out crawlers and slower pages", async () => {
    const r = await judge({
      siteUrl: URL,
      pairs: [{ path: "/", before, after: before }],
      robots: { before: "User-agent: *\nAllow: /\n", after: "User-agent: *\nDisallow: /\n" },
      speed: { beforeLcpMs: 1800, afterLcpMs: 3200 },
    });
    expect(r.passed).toBe(false);
    expect(r.checks.filter((c) => !c.passed).map((c) => c.name)).toEqual([
      "Crawlers can reach the home page",
      "Largest content paint (ESTIMATED, lab)",
    ]);
  });

  it("guards the brand voice in new copy", async () => {
    const r = await judge({
      siteUrl: URL,
      pairs: [{ path: "/", before, after: before }],
      addedCopy: ["Guaranteed 20% ROI"],
      bannedClaims: ["guaranteed"],
    });
    expect(r.passed).toBe(false);
  });
});

describe("preview noindex header", () => {
  it("ignores the host's own noindex on a preview, but not on a real address", async () => {
    const headers = { "x-robots-tag": "noindex" };
    const onPreview = await judge({
      siteUrl: URL,
      pairs: [
        {
          path: "/",
          before,
          after: makePage({
            url: "https://my-app-abc.vercel.app/",
            raw: healthyHtml(),
            rendered: healthyHtml(),
            headers,
          }),
        },
      ],
    });
    expect(onPreview.checks.find((c) => c.name.startsWith("Still indexable"))?.passed).toBe(true);

    const onRealSite = await judge({
      siteUrl: URL,
      pairs: [
        {
          path: "/",
          before,
          after: makePage({ url: URL, raw: healthyHtml(), rendered: healthyHtml(), headers }),
        },
      ],
    });
    expect(onRealSite.checks.find((c) => c.name.startsWith("Still indexable"))?.passed).toBe(false);
  });
});

describe("a preview is judged on the page, not on the address it is served from", () => {
  const page = (url: string, canonical: string): CrawlPage =>
    ({
      url,
      status: 200,
      raw: {
        canonical,
        title: "Roof surveys | Northgate",
        metaRobots: "",
        headers: {},
        wordCount: 500,
        h1: ["Roof surveys"],
        html: "<html></html>",
      },
      bots: {},
    }) as unknown as CrawlPage;

  it("does not count a preview's canonical as pointing at another website", async () => {
    const live = page("https://northgate.example/", "https://northgate.example/");
    const preview = page("https://abc123.vercel.app/", "https://northgate.example/");
    const report = await judge({
      siteUrl: "https://northgate.example",
      pairs: [{ path: "/", before: live, after: preview }],
      facts: [],
    } as never);
    const check = report.checks.find((c) => c.name === "No new serious problems")!;
    expect(check.after, "the preview address must not add a problem of its own").toBe(check.before);
    expect(check.passed).toBe(true);
  });
});
