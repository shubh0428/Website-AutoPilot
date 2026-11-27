import { describe, expect, it } from "vitest";
import { hasDashes } from "@autopilot/core";
import { parseRobots, isAllowed, extractPage } from "@autopilot/rules";
import { makeSite } from "@autopilot/rules/testing";
import {
  FIXERS,
  altFromFilename,
  closestLivePage,
  fitText,
  gatekeeperRedirects,
  gatekeeperRobots,
  gatekeeperSoft404,
  lanternAlt,
  lanternH1,
  markerSchema,
  scribeMeta,
  sprinterLazy,
  cartographerSitemap,
  cartographerLlms,
} from "./fixers";
import { fileForPath, projectKind, setNextMetadata } from "./repo";
import type { FixInput } from "./types";

const STATIC = {
  "index.html": `<!doctype html><html lang="en"><head><title>Home</title></head><body><main><h2>Calm homes</h2>
<img src="/img/hero.jpg"><img src="/img/team-photo_2.jpg"><img src="/img/kitchen-oak.jpg"><img src="/img/x.jpg" alt="ok">
<video src="/v.mp4" autoplay preload="auto"></video></main></body></html>`,
  "about.html": "<html><head><title>About</title></head><body><h1>About</h1></body></html>",
  "robots.txt": "User-agent: *\nDisallow: /admin/\nUser-agent: GPTBot\nDisallow: /\n",
};

function input(files: Record<string, string>, patch: Partial<FixInput> = {}): FixInput {
  return {
    site: makeSite("https://studionord.example/"),
    issue: {
      id: "i1",
      ruleId: "R004",
      titlePlain: "x",
      pageUrl: "https://studionord.example/",
      evidence: { urls: [], verified: true },
    },
    repo: { list: async () => Object.keys(files), read: async (p) => files[p] ?? null },
    facts: [
      { key: "brand_name", value: "Studio Nord", confirmed: true },
      { key: "phone", value: "+45 12 34 56 78", confirmed: true },
      { key: "office_address", value: "Nyhavn 1", confirmed: true },
    ],
    pages: [
      {
        url: "https://studionord.example/",
        status: 200,
        title: "Home",
        h1: "Calm homes",
        description: null,
        private: false,
      },
      {
        url: "https://studionord.example/about",
        status: 200,
        title: "About",
        h1: "About",
        description: "Who we are.",
        private: false,
      },
      {
        url: "https://studionord.example/blog/old",
        status: 404,
        title: null,
        h1: null,
        description: null,
        private: false,
      },
      {
        url: "https://studionord.example/admin/login",
        status: 401,
        title: null,
        h1: null,
        description: null,
        private: true,
      },
    ],
    ...patch,
  };
}

const withRule = (
  i: FixInput,
  ruleId: string,
  pageUrl = "https://studionord.example/",
  urls: string[] = [],
) => ({
  ...i,
  issue: { ...i.issue, ruleId, pageUrl, evidence: { urls, verified: true } },
});

describe("repo mapping", () => {
  it("finds files for URLs in static and Next.js projects", () => {
    expect(projectKind(Object.keys(STATIC))).toBe("static");
    expect(fileForPath("static", Object.keys(STATIC), "/about")).toBe("about.html");
    const next = ["app/layout.tsx", "app/page.tsx", "app/(marketing)/pricing/page.tsx", "package.json"];
    expect(projectKind(next)).toBe("next-app");
    expect(fileForPath("next-app", next, "/pricing")).toBe("app/(marketing)/pricing/page.tsx");
    expect(fileForPath("next-app", next, "/")).toBe("app/page.tsx");
  });

  it("edits Next.js metadata in place or adds it", () => {
    const added = setNextMetadata('import x from "y";\n\nexport default function P() { return null; }\n', {
      title: "A",
      description: "B",
    });
    expect(added).toContain('export const metadata = {\n  title: "A",\n  description: "B",\n};');
    const replaced = setNextMetadata('export const metadata: Metadata = {\n  title: "Old",\n};\n', {
      title: "New",
      description: "D",
    });
    expect(replaced).toContain('title: "New"');
    expect(replaced).toContain('description: "D"');
  });
});

describe("fixers", () => {
  it("Gatekeeper robots.txt welcomes AI bots and keeps admin closed", async () => {
    const d = (await gatekeeperRobots(input(STATIC)))!;
    const robots = parseRobots(d.files[0]!.content!);
    expect(isAllowed(robots, "GPTBot", "/")).toBe(true);
    expect(isAllowed(robots, "ClaudeBot", "/projects")).toBe(true);
    expect(isAllowed(robots, "Googlebot", "/admin/x")).toBe(false);
    expect(d.files[0]!.content).toContain("Sitemap: https://studionord.example/sitemap.xml");
    expect(d.tier).toBe("amber");
  });

  it("Gatekeeper adds a real 404 page and redirects dead links", async () => {
    const nf = (await gatekeeperSoft404(withRule(input(STATIC), "R002")))!;
    expect(nf.files[0]!.path).toBe("404.html");
    const r = (await gatekeeperRedirects(
      // Evidence lists the dead page and the live page that links to it; only the dead page is redirected.
      withRule(input(STATIC), "R003", "https://studionord.example/blog/old", [
        "https://studionord.example/blog/old",
        "https://studionord.example/about",
      ]),
    ))!;
    const cfg = JSON.parse(r.files[0]!.content!);
    expect(cfg.redirects).toEqual([{ source: "/blog/old", destination: "/", permanent: true }]);
    expect(
      closestLivePage("/projects/old-flat", ["https://x.example/projects/new", "https://x.example/"]),
    ).toBe("/projects/new");
  });

  it("Cartographer sitemap and llms.txt skip private pages", async () => {
    const s = (await cartographerSitemap(withRule(input(STATIC), "R006")))!;
    expect(s.files[0]!.content).toContain("<loc>https://studionord.example/about</loc><lastmod>");
    expect(s.files[0]!.content).not.toContain("admin");
    expect(s.files[0]!.content).not.toContain("blog/old");
    const l = (await cartographerLlms(withRule(input(STATIC), "R018")))!;
    expect(l.files[0]!.content).toContain("## Key facts");
    expect(l.files[0]!.content).toContain("Phone: +45 12 34 56 78");
    expect(l.files[0]!.content).not.toContain("admin");
  });

  it("Marker adds Organization schema from confirmed facts", async () => {
    const d = (await markerSchema(withRule(input(STATIC), "R015")))!;
    const page = extractPage({
      html: d.files[0]!.content!,
      url: "https://studionord.example/",
      ua: "human",
      mode: "raw",
    });
    const org = page.jsonld[0] as Record<string, unknown>;
    expect(org.name).toBe("Studio Nord");
    expect(org.telephone).toBe("+45 12 34 56 78");
  });

  it("Scribe writes titles and descriptions within limits without an LLM", async () => {
    const d = (await scribeMeta(withRule(input(STATIC), "R011")))!;
    const page = extractPage({
      html: d.files[0]!.content!,
      url: "https://studionord.example/",
      ua: "human",
      mode: "raw",
    });
    expect(page.title!.length).toBeGreaterThanOrEqual(30);
    expect(page.title!.length).toBeLessThanOrEqual(65);
    expect(page.metaDescription!.length).toBeGreaterThanOrEqual(70);
    expect(page.metaDescription!.length).toBeLessThanOrEqual(160);
    expect(hasDashes(d.whyPlain)).toBe(false);
    expect(fitText("word ".repeat(60), 70, 160).length).toBeLessThanOrEqual(160);
  });

  it("Lantern adds alt text and a single H1, Sprinter lazy loads", async () => {
    const alt = (await lanternAlt(withRule(input(STATIC), "R014")))!;
    expect(alt.files[0]!.content).toContain('src="/img/team-photo_2.jpg" alt="Team"');
    expect(altFromFilename("/img/kitchen-oak.jpg")).toBe("Kitchen oak");
    const h1 = (await lanternH1(withRule(input(STATIC), "R012")))!;
    expect(h1.files[0]!.content).toContain("<h1>Calm homes</h1>");
    const lazy = (await sprinterLazy(withRule(input(STATIC), "R029")))!;
    expect(lazy.files[0]!.content).toContain('src="/img/kitchen-oak.jpg" loading="lazy"');
    expect(lazy.files[0]!.content).not.toContain('src="/img/hero.jpg" loading');
    expect(lazy.files[0]!.content).toContain('preload="metadata"');
  });

  it("maps every P3 rule to a fixer", () => {
    for (const r of ["R002", "R003", "R004", "R006", "R011", "R012", "R014", "R015", "R018", "R029"])
      expect(FIXERS[r]).toBeTypeOf("function");
  });
});
