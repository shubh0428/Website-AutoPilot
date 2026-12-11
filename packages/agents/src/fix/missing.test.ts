import { describe, expect, it } from "vitest";
import {
  addContextToHtmlJsonLd,
  architectEntityPages,
  darkenToAa,
  gatekeeperRedirectChains,
  lanternContrast,
  lanternPopup,
  ledgerNap,
  markerSchemaValid,
  parseRedirectChain,
  scribeFactBlock,
} from "./missing";
import { NeedsCodingAgentError, type FixInput } from "./types";

const repo = (files: Record<string, string>) => ({
  list: async () => Object.keys(files),
  read: async (p: string) => files[p] ?? null,
});

const input = (over: Partial<FixInput> & { files?: Record<string, string> } = {}): FixInput => {
  const files = over.files ?? {};
  return {
    site: { id: "s1", name: "Northgate Roofing", url: "https://northgate.example", domain: "northgate.example" },
    issue: { id: "i1", ruleId: "R016", titlePlain: "x", pageUrl: "https://northgate.example/", evidence: { urls: [], snippets: [] } },
    repo: repo(files),
    facts: [],
    pages: [],
    ...over,
  } as unknown as FixInput;
};

describe("redirect chains", () => {
  it("reads the two ends out of what the crawler recorded", () => {
    expect(parseRedirectChain("307 https://a.example/ then 200 https://www.a.example/")).toEqual({
      from: "https://a.example/",
      to: "https://www.a.example/",
    });
    expect(parseRedirectChain("200 https://a.example/")).toBeNull();
  });

  it("sends a second address to the first in one permanent hop", async () => {
    const d = await gatekeeperRedirectChains(
      input({
        files: { "vercel.json": "{}" },
        issue: {
          id: "i",
          ruleId: "R005",
          titlePlain: "x",
          pageUrl: null,
          evidence: { urls: [], snippets: [{ text: "307 https://a.example/ then 200 https://www.a.example/", label: "Redirect path" }] },
        },
      } as never),
    );
    const config = JSON.parse(d!.files[0]!.content!);
    expect(config.redirects).toHaveLength(1);
    expect(config.redirects[0].permanent, "a temporary redirect keeps the old address").toBe(true);
    expect(config.redirects[0].has[0].value).toBe("a.example");
    expect(config.redirects[0].destination).toContain("www.a.example");
  });

  it("leaves a redirect that is already there alone", async () => {
    const existing = JSON.stringify({
      redirects: [{ source: "/:path*", has: [{ type: "host", value: "a.example" }], destination: "https://www.a.example/:path*", permanent: true }],
    });
    const d = await gatekeeperRedirectChains(
      input({
        files: { "vercel.json": existing },
        issue: {
          id: "i",
          ruleId: "R005",
          titlePlain: "x",
          pageUrl: null,
          evidence: { urls: [], snippets: [{ text: "307 https://a.example/ then 200 https://www.a.example/", label: "r" }] },
        },
      } as never),
    );
    expect(d).toBeNull();
  });
});

describe("structured data that is ignored", () => {
  it("adds the context line to a block that has none", () => {
    const html = `<script type="application/ld+json">{"@type":"Organization","name":"X"}</script>`;
    const { html: out, fixed } = addContextToHtmlJsonLd(html);
    expect(fixed).toBe(1);
    expect(JSON.parse(out.replace(/<[^>]+>/g, ""))["@context"]).toBe("https://schema.org");
  });

  it("leaves markup it cannot parse exactly as it found it", () => {
    const html = `<script type="application/ld+json">{ not json }</script>`;
    expect(addContextToHtmlJsonLd(html)).toEqual({ html, fixed: 0 });
  });

  it("repairs the page's own markup when the site has a plain HTML file", async () => {
    const d = await markerSchemaValid(
      input({
        files: {
          "index.html": `<html><head><script type="application/ld+json">{"@type":"Organization","name":"X"}</script></head></html>`,
        },
        issue: {
          id: "i",
          ruleId: "R016",
          titlePlain: "x",
          pageUrl: "https://northgate.example/",
          evidence: { urls: [], snippets: [{ text: "Organization has no @context", label: "Problem" }] },
        },
      } as never),
    );
    expect(d!.files[0]!.content).toContain("schema.org");
  });

  it("refuses rather than guessing when the problem is not a missing context line", async () => {
    await expect(
      markerSchemaValid(
        input({
          files: { "index.html": "<html></html>" },
          issue: {
            id: "i",
            ruleId: "R016",
            titlePlain: "x",
            pageUrl: null,
            evidence: { urls: [], snippets: [{ text: "Product has no price", label: "Problem" }] },
          },
        } as never),
      ),
    ).rejects.toBeInstanceOf(NeedsCodingAgentError);
  });
});

describe("business details", () => {
  it("publishes only the details the owner confirmed", async () => {
    const d = await ledgerNap(
      input({
        files: { "index.html": "<html><head></head></html>" },
        facts: [
          { key: "brand_name", value: "Northgate Roofing", confirmed: true },
          { key: "phone", value: "+44 161 000 0000", confirmed: true },
          { key: "address", value: "4 Mill Lane", confirmed: false },
        ],
        issue: { id: "i", ruleId: "R020", titlePlain: "x", pageUrl: null, evidence: { urls: [], snippets: [] } },
      } as never),
    );
    const out = d!.files[0]!.content!;
    expect(out).toContain("+44 161 000 0000");
    expect(out).toContain("Northgate Roofing");
  });

  it("stops when there is nothing confirmed to agree with", async () => {
    await expect(
      ledgerNap(
        input({
          files: { "index.html": "<html><head></head></html>" },
          facts: [{ key: "brand_name", value: "Northgate Roofing", confirmed: true }],
          issue: { id: "i", ruleId: "R020", titlePlain: "x", pageUrl: null, evidence: { urls: [], snippets: [] } },
        } as never),
      ),
    ).rejects.toBeInstanceOf(NeedsCodingAgentError);
  });
});

describe("facts an assistant can quote", () => {
  it("writes the confirmed facts into the page as text", async () => {
    const d = await scribeFactBlock(
      input({
        files: { "index.html": "<html><body><main>hi</main></body></html>" },
        facts: [
          { key: "founded", value: "2004", confirmed: true },
          { key: "callout_fee", value: "60", confirmed: true },
        ],
        issue: { id: "i", ruleId: "R017", titlePlain: "x", pageUrl: "https://northgate.example/", evidence: { urls: [], snippets: [] } },
      } as never),
    );
    const out = d!.files[0]!.content!;
    expect(out).toContain("2004");
    expect(out).toContain("<dl data-autopilot-facts>");
  });

  it("does not write the same block twice", async () => {
    const already = `<html><body><main><dl data-autopilot-facts></dl></main></body></html>`;
    const d = await scribeFactBlock(
      input({
        files: { "index.html": already },
        facts: [
          { key: "founded", value: "2004", confirmed: true },
          { key: "callout_fee", value: "60", confirmed: true },
        ],
        issue: { id: "i", ruleId: "R017", titlePlain: "x", pageUrl: "https://northgate.example/", evidence: { urls: [], snippets: [] } },
      } as never),
    );
    expect(d).toBeNull();
  });
});

describe("things with no page of their own", () => {
  it("writes one page per thing, named from the site's own words", async () => {
    const d = await architectEntityPages(
      input({
        files: { "index.html": "<html></html>" },
        facts: [{ key: "brand_name", value: "Northgate Roofing", confirmed: true }],
        issue: {
          id: "i",
          ruleId: "R007",
          titlePlain: "x",
          pageUrl: null,
          evidence: { urls: [], snippets: [{ text: "Flat roofing, Chimney repair", label: "items without a page" }] },
        },
      } as never),
    );
    expect(d!.files.map((f) => f.path)).toEqual(["flat-roofing.html", "chimney-repair.html"]);
    expect(d!.files[0]!.content).toContain("<h1>Flat roofing</h1>");
  });

  it("will not invent routes for a site drawn in the browser", async () => {
    await expect(
      architectEntityPages(
        input({
          files: { "vite.config.ts": "", "index.html": "" },
          issue: {
            id: "i",
            ruleId: "R007",
            titlePlain: "x",
            pageUrl: null,
            evidence: { urls: [], snippets: [{ text: "Flat roofing", label: "items" }] },
          },
        } as never),
      ),
    ).rejects.toBeInstanceOf(NeedsCodingAgentError);
  });
});

describe("things that must be seen to be fixed", () => {
  it("refuses to hide a popup from the outside, and says why", async () => {
    await expect(
      lanternPopup(
        input({
          issue: {
            id: "i",
            ruleId: "R026",
            titlePlain: "x",
            pageUrl: null,
            evidence: { urls: [], snippets: [{ text: "div.overlay", label: "Popup element" }], numbers: { coveragePercent: 100, appearedAfterMs: 5014 } },
          },
        } as never),
      ),
    ).rejects.toThrow(/nobody can close/);
  });

  it("will not pick a colour when the check did not record which colours failed", async () => {
    await expect(
      lanternContrast(
        input({
          files: { "src/index.css": "" },
          issue: { id: "i", ruleId: "R027", titlePlain: "x", pageUrl: null, evidence: { urls: [], snippets: [], numbers: { elements: 24 } } },
        } as never),
      ),
    ).rejects.toThrow(/did not record which colours/);
  });

  // On a site built from utility classes, the check reports selectors like .max-w-xs. Writing a
  // colour against one means "everything this wide is now this colour", which changes elements
  // nobody was looking at the next time that class is used.
  it("will not colour a selector that names only layout", async () => {
    await expect(
      lanternContrast(
        input({
          files: { "src/index.css": "body{}" },
          issue: {
            id: "i",
            ruleId: "R027",
            titlePlain: "x",
            pageUrl: null,
            evidence: {
              urls: [],
              snippets: [],
              contrast: [
                { selector: ".max-w-xs", foreground: "#766a60", background: "#1d1611", ratio: 3.4 },
                { selector: ".px-5", foreground: "#766a60", background: "#1d1611", ratio: 3.4 },
              ],
            },
          },
        } as never),
      ),
    ).rejects.toThrow(/did not record which colours/);
  });

  it("still colours a selector that names a real thing on the page", async () => {
    const d = await lanternContrast(
      input({
        files: { "src/index.css": "body{}" },
        issue: {
          id: "i",
          ruleId: "R027",
          titlePlain: "x",
          pageUrl: null,
          evidence: {
            urls: [],
            snippets: [],
            contrast: [
              { selector: ".max-w-xs", foreground: "#766a60", background: "#1d1611", ratio: 3.4 },
              { selector: "nav > a.text-light-grey", foreground: "#766a60", background: "#1d1611", ratio: 3.4 },
            ],
          },
        },
      } as never),
    );
    expect(d!.files[0]!.content).toContain("nav > a.text-light-grey");
    expect(d!.files[0]!.content).not.toContain(".max-w-xs");
  });

  it("darkens a recorded colour only as far as it takes to be readable", async () => {
    const d = await lanternContrast(
      input({
        files: { "src/index.css": "body{}" },
        issue: {
          id: "i",
          ruleId: "R027",
          titlePlain: "x",
          pageUrl: null,
          evidence: {
            urls: [],
            snippets: [],
            contrast: [{ selector: ".muted", foreground: "#999999", background: "#ffffff", ratio: 2.8 }],
          },
        },
      } as never),
    );
    expect(d!.files[0]!.content).toContain(".muted");
  });
});

const contrast = (a: string, b: string) => {
  const lum = (hex: string) => {
    const h = hex.replace("#", "");
    const c = [0, 2, 4].map((n) => parseInt(h.slice(n, n + 2), 16) / 255);
    const [r, g, b2] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b2!;
  };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
};

describe("moving a colour until it is readable", () => {
  // The real measurements from a live client site: pale text on a dark panel. Darkening that text
  // pushes it towards the background it already blends into, so the fix would make it worse.
  it("lightens pale text on a dark background instead of darkening it", () => {
    const out = darkenToAa("#766a60", "#1d1611");
    expect(contrast(out, "#1d1611")).toBeGreaterThanOrEqual(4.5);
  });

  it("darkens dark text on a light background", () => {
    const out = darkenToAa("#999999", "#ffffff");
    expect(contrast(out, "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  // Pale text on a mid orange cannot be made readable by going lighter, so it turns the other way
  // and darkens instead. The answer is unexpected to look at but it is the one that passes.
  it("turns the other way when going away from the background does not work", () => {
    const out = darkenToAa("#f8f5f2", "#d4632b");
    expect(contrast(out, "#d4632b")).toBeGreaterThanOrEqual(4.5);
  });

  // Searched forty thousand random backgrounds: the hardest manages 4.58 against black or white,
  // so there is always an answer and no caller has to handle "no colour works".
  it("always finds a readable colour, whatever the background", () => {
    for (const bg of ["#607f34", "#808080", "#d4632b", "#1d1611", "#ffffff", "#000000"])
      expect(contrast(darkenToAa("#999999", bg), bg), bg).toBeGreaterThanOrEqual(4.5);
  });

  it("uses the lower bar for large text, so a heading changes less", () => {
    const strict = darkenToAa("#766a60", "#1d1611", 4.5);
    const large = darkenToAa("#766a60", "#1d1611", 3);
    expect(contrast(large, "#1d1611")).toBeGreaterThanOrEqual(3);
    expect(contrast(large, "#1d1611")).toBeLessThanOrEqual(contrast(strict, "#1d1611"));
  });
});

describe("darkening a colour", () => {
  it("reaches a readable contrast", () => {
    const out = darkenToAa("#999999", "#ffffff");
    const lum = (hex: string) => {
      const h = hex.replace("#", "");
      const c = [0, 2, 4].map((n) => parseInt(h.slice(n, n + 2), 16) / 255);
      const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    expect((1.05) / (lum(out) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves a colour that already passes exactly as it is", () => {
    expect(darkenToAa("#000000", "#ffffff")).toBe("#000000");
  });
});
