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
  // healthyHtml carries a canonical pointing at the real site, which is exactly what a preview
  // deployment serves: the right markup, from a throwaway address.
  const live = makePage({ url: URL, raw: healthyHtml(), rendered: healthyHtml() });
  const preview = makePage({
    url: "https://cornelian-abc123.vercel.app/",
    raw: healthyHtml(),
    rendered: healthyHtml(),
  });

  it("does not count a preview's canonical as pointing at another website", async () => {
    const report = await judge({ siteUrl: URL, pairs: [{ path: "/", before: live, after: preview }] });
    const check = report.checks.find((c) => c.name === "No new serious problems")!;
    expect(check.after, "the address a preview is served from must not add a problem of its own").toBe(
      check.before,
    );
    expect(check.passed).toBe(true);
  });

  it("still counts a canonical that really does point at somebody else's site", async () => {
    // Replaced rather than added: a second canonical is ignored, so appending one would prove nothing.
    const html = healthyHtml().replace(
      /<link rel="canonical"[^>]*>/,
      `<link rel="canonical" href="https://someone-else.example/">`,
    );
    const elsewhere = makePage({ url: URL, raw: html, rendered: html });
    const report = await judge({ siteUrl: URL, pairs: [{ path: "/", before: live, after: elsewhere }] });
    const check = report.checks.find((c) => c.name === "No new serious problems")!;
    expect(check.after).toBeGreaterThan(Number(check.before));
  });
});
