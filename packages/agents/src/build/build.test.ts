import { afterEach, describe, expect, it } from "vitest";
import { hasDashes, type Fact } from "@autopilot/core";
import { extractPage } from "@autopilot/rules";
import { makeSite } from "@autopilot/rules/testing";
import { FIXERS } from "../fix/fixers";
import { NeedsCodingAgentError, type FixInput } from "../fix/types";
import {
  addToSitemap,
  entitiesFromFacts,
  entityFromRow,
  planEntityPages,
  shellFrom,
  uniqueFacts,
} from "./architect";
import { jaccard, shingles, staticPages } from "./common";
import {
  EXPERIMENT_DAYS,
  decideExperiment,
  pickTitleCandidates,
  templateTitle,
  type GscRow,
} from "./experiments";
import { architectLegal } from "./legal";
import { cartographerLinks, pickLinkSources } from "./links";
import { gatekeeperOutbound, replaceDeadLink, setOutboundFetch, withExternalLinks } from "./outbound";
import {
  applyTranslation,
  detectLanguageVersions,
  glossaryFrom,
  keepsGlossary,
  parseTranslation,
  polyglotHreflang,
} from "./polyglot";
import {
  addPrerenderPlugin,
  inlineScriptContent,
  jsStringValue,
  prerenderRoutes,
  rendererPrerender,
} from "./renderer";

const SITE = "https://studionord.example/";
const shell = (main: string, extra = "") =>
  `<!doctype html><html lang="en"><head><title>T</title>${extra}</head><body><header><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/services">Services</a></nav></header><main>${main}</main><footer><a href="/privacy">Privacy</a></footer></body></html>`;

function input(files: Record<string, string>, patch: Partial<FixInput> = {}, ruleId = "R007"): FixInput {
  return {
    site: makeSite(SITE),
    issue: { id: "i1", ruleId, titlePlain: "x", pageUrl: SITE, evidence: { urls: [], verified: true } },
    repo: { list: async () => Object.keys(files), read: async (p) => files[p] ?? null },
    facts: [
      { key: "brand_name", value: "Studio Nord", confirmed: true },
      { key: "email", value: "hello@studionord.example", confirmed: true },
      { key: "office_address", value: "Nyhavn 12, Copenhagen", confirmed: true },
    ],
    pages: [],
    ...patch,
  };
}

const PROJECTS: Fact = {
  key: "projects",
  confirmed: true,
  value: [
    { name: "Frederiksberg Villa", area: "240 m2", year: 2023, style: "Nordic modern", rooms: 7 },
    { name: "Osterbro Loft", area: "90 m2" },
    "Vesterbro Studio",
    { name: "Nyhavn Apartment", area: "120 m2", year: 2021, style: "Warm minimal" },
  ],
};

describe("Architect programmatic pages", () => {
  it("reads entities from confirmed list facts only", () => {
    const es = entitiesFromFacts([
      PROJECTS,
      {
        key: "products",
        value: [{ name: "Oak table", price: "900 EUR", wood: "oak", size: "2 m" }],
        confirmed: false,
      },
    ]);
    expect(es.map((e) => e.slug)).toEqual([
      "frederiksberg-villa",
      "osterbro-loft",
      "vesterbro-studio",
      "nyhavn-apartment",
    ]);
    expect(es[0]!.facts).toEqual([
      ["Area", "240 m2"],
      ["Year", "2023"],
      ["Style", "Nordic modern"],
      ["Rooms", "7"],
    ]);
    // Values every sibling shares are not unique facts.
    expect(
      uniqueFacts(es[0]!, [...es, { ...es[0]!, slug: "copy", facts: [["Area", "240 m2"]] }]).map(([l]) => l),
    ).toEqual(["Year", "Style", "Rooms"]);
  });

  it("builds a page per entity with facts, breadcrumb and Place JSON-LD, and blocks thin ones", async () => {
    const files = {
      "index.html": shell("<h1>Studio Nord</h1>", '<link rel="stylesheet" href="/site.css">'),
      "projects/nyhavn-apartment.html": shell("<h1>Nyhavn Apartment</h1>"),
    };
    const existing = await staticPages(input(files).repo, Object.keys(files), "");
    const plan = planEntityPages({
      entities: entitiesFromFacts([PROJECTS]),
      existing,
      files: Object.keys(files),
      pub: "",
      brand: "Studio Nord",
      origin: "https://studionord.example",
      shell: shellFrom(files["index.html"]),
    });
    expect(plan.skipped.map((e) => e.name)).toEqual(["Nyhavn Apartment"]);
    expect(plan.blocked.map((b) => [b.entity.name, b.uniqueFacts])).toEqual([
      ["Osterbro Loft", 1],
      ["Vesterbro Studio", 0],
    ]);
    expect(plan.blocked[0]!.reasonPlain).toMatch(/only 1 fact of its own/);
    expect(plan.pages).toHaveLength(1);
    const page = plan.pages[0]!;
    expect(page.file).toBe("projects/frederiksberg-villa.html");
    const cap = extractPage({
      html: page.html,
      url: "https://studionord.example/projects/frederiksberg-villa",
      ua: "human",
      mode: "raw",
    });
    expect(cap.title).toBe("Frederiksberg Villa | Studio Nord");
    expect(cap.metaDescription!.length).toBeGreaterThanOrEqual(70);
    expect(cap.h1).toEqual(["Frederiksberg Villa"]);
    expect(cap.htmlLang).toBe("en");
    expect(page.html).toContain('<link rel="stylesheet" href="/site.css">');
    expect(page.html).toContain('<tr><th scope="row">Style</th><td>Nordic modern</td></tr>');
    expect(page.html).toContain(
      '<nav aria-label="Breadcrumb"><a href="/">Home</a> / <span>Frederiksberg Villa</span></nav>',
    );
    expect(cap.jsonld.map((j) => (j as { "@type": string })["@type"])).toEqual(["Place", "BreadcrumbList"]);
    expect(cap.links.some((l) => l.href === "https://studionord.example/" && /Back to/.test(l.text))).toBe(
      true,
    );
    expect(hasDashes(page.html)).toBe(false);
  });

  it("blocks a near copy of an existing page (word 5-shingle Jaccard above 0.8)", async () => {
    const story = Array.from(
      { length: 60 },
      (_, n) => `Room ${n} uses oak, linen and soft light number ${n * 7}.`,
    ).join(" ");
    const files = {
      "index.html": shell("<h1>Home</h1>"),
      "projects.html": shell(`<h1>Projects</h1><p>${story}</p>`),
    };
    const entities = entitiesFromFacts([
      {
        key: "projects",
        confirmed: true,
        value: [{ name: "Copy House", description: story, area: "1 m2", year: 2020, style: "Calm" }],
      },
    ]);
    const existing = await staticPages(input(files).repo, Object.keys(files), "");
    const plan = planEntityPages({
      entities,
      existing,
      files: Object.keys(files),
      pub: "",
      brand: "Studio Nord",
      origin: "https://studionord.example",
      shell: shellFrom(files["index.html"]),
    });
    expect(plan.pages).toHaveLength(0);
    expect(plan.blocked[0]!.similarTo).toBe("/projects");
    expect(plan.blocked[0]!.similarity).toBeGreaterThan(0.8);
    expect(plan.blocked[0]!.reasonPlain).toMatch(/near copy of \/projects/);
    expect(jaccard(shingles("a b c d e f"), shingles("a b c d e f"))).toBe(1);
  });

  it("maps a content row to an entity without private or bookkeeping columns", () => {
    const e = entityFromRow(
      "shop.products",
      {
        id: 4,
        name: "Oak table",
        slug: "oak-table",
        price: "900 EUR",
        wood: "Oak",
        owner_email: "x@y.z",
        published: false,
        created_at: "2026-01-01",
      },
      { key: "id", publishColumn: "published", slugColumn: "slug" },
    )!;
    expect(e).toMatchObject({ group: "products", slug: "oak-table", price: "900 EUR" });
    expect(e.facts).toEqual([
      ["Price", "900 EUR"],
      ["Wood", "Oak"],
    ]);
  });

  it("adds new URLs to a sitemap or writes one", () => {
    const old = '<?xml version="1.0"?><urlset><url><loc>https://a.example/</loc></url></urlset>';
    expect(addToSitemap(old, ["https://a.example/x", "https://a.example/"], [], "2026-11-28")).toContain(
      "<url><loc>https://a.example/x</loc><lastmod>2026-11-28</lastmod></url>\n</urlset>",
    );
    expect(
      addToSitemap(null, ["https://a.example/x"], ["https://a.example/"], "2026-11-28").match(/<loc>/g),
    ).toHaveLength(2);
  });
});

describe("Architect legal pages (R028)", () => {
  it("creates privacy and terms from confirmed facts and links them in the footer", async () => {
    const files = {
      "index.html": shell("<h1>Home</h1>").replace(
        '<a href="/privacy">Privacy</a>',
        '<a href="#">Privacy policy</a>',
      ),
      "contact.html": shell("<h1>Contact</h1>"),
    };
    const d = (await architectLegal(input(files, {}, "R028")))!;
    expect(d.tier).toBe("red");
    expect(d.files.map((f) => f.path)).toEqual(["index.html", "privacy.html", "terms.html"]);
    expect(d.files[0]!.content).toContain('<a href="/privacy">Privacy policy</a>');
    expect(d.files[0]!.content).toContain('<a href="/terms">Terms</a></footer>');
    expect(d.files[1]!.content).toContain("Studio Nord, Nyhavn 12, Copenhagen");
    expect(d.files[1]!.content).toContain("mailto:hello@studionord.example");
    expect(d.files[2]!.content).toContain("<h1>Terms of use</h1>");
    for (const f of d.files) expect(hasDashes(f.content!)).toBe(false);
  });

  it("keeps an existing privacy page and adds only terms; frameworks go to the coding agent", async () => {
    const d = (await architectLegal(
      input(
        { "index.html": shell("<h1>Home</h1>"), "privacy.html": shell("<h1>Privacy</h1>") },
        { facts: [] },
        "R028",
      ),
    ))!;
    expect(d.files.map((f) => f.path)).toEqual(["index.html", "terms.html"]);
    expect(d.files[1]!.content).toContain("contact us through this website");
    await expect(
      architectLegal(input({ "app/layout.tsx": "", "app/page.tsx": "" }, {}, "R028")),
    ).rejects.toBeInstanceOf(NeedsCodingAgentError);
  });
});

describe("Renderer (R001)", () => {
  const page = `<!doctype html><html lang="en"><head><title>Services</title></head><body><main><h1>Services</h1><div id="app"></div><script>document.getElementById("app").innerHTML = "<p>Full home design, \\"calm\\" rooms.</p>";</script></main></body></html>`;

  it("moves literal innerHTML into the page and neutralises the script", () => {
    expect(jsStringValue('"a\\"b\\n"')).toBe('a"b\n');
    expect(jsStringValue("`x ${y}`")).toBeNull();
    const out = inlineScriptContent(page);
    expect(out.moved).toEqual(["app"]);
    expect(out.html).toContain('<div id="app"><p>Full home design, "calm" rooms.</p></div>');
    expect(out.html).not.toContain(".innerHTML =");
    expect(extractPage({ html: out.html, url: SITE, ua: "googlebot", mode: "raw" }).visibleText).toContain(
      "Full home design",
    );
  });

  it("drafts the change for static sites and sends frameworks to the coding agent", async () => {
    const d = (await rendererPrerender(
      input(
        { "index.html": shell(""), "services.html": page },
        {
          issue: {
            id: "i",
            ruleId: "R001",
            titlePlain: "x",
            pageUrl: `${SITE}services`,
            evidence: { urls: [], verified: true },
          },
        },
        "R001",
      ),
    ))!;
    expect(d.agent).toBe("Renderer");
    expect(d.files[0]!.path).toBe("services.html");
    await expect(rendererPrerender(input({ "app/layout.tsx": "" }, {}, "R001"))).rejects.toThrow(
      "SSR or prerender needs the coding agent",
    );
  });
});

describe("Client rendered apps (Vite)", () => {
  const VITE = {
    "vite.config.ts": `import { defineConfig } from "vite";\nimport react from "@vitejs/plugin-react";\n\nexport default defineConfig({\n  plugins: [react()],\n});\n`,
    "package.json": JSON.stringify({ name: "site", devDependencies: { vite: "5.4.0" } }, null, 2),
    "index.html": `<!doctype html><html lang="en"><head><title>Home</title></head><body><div id="root"></div></body></html>`,
    "src/main.tsx": "",
    "vercel.json": '{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }',
  };
  const spa = (patch: Partial<FixInput> = {}, ruleId = "R001") => input(VITE, patch, ruleId);

  it("proposes prerendering for every page the crawl found, and never auto merges", async () => {
    const pages = [
      { url: `${SITE}`, status: 200, title: null, h1: null, description: null, private: false },
      { url: `${SITE}about`, status: 200, title: null, h1: null, description: null, private: false },
      { url: `${SITE}admin`, status: 200, title: null, h1: null, description: null, private: true },
      { url: `${SITE}gone`, status: 404, title: null, h1: null, description: null, private: false },
    ];
    expect(prerenderRoutes(pages)).toEqual(["/", "/about"]);

    const d = (await rendererPrerender(spa({ pages })))!;
    expect(d.agent).toBe("Renderer");
    // Red: a build change always waits for a person, whatever the approval mode.
    expect(d.tier).toBe("red");
    expect(d.files.map((f) => f.path).sort()).toEqual(["package.json", "vite.config.ts"]);
    const config = d.files.find((f) => f.path === "vite.config.ts")!.content!;
    expect(config).toContain('import prerender from "@prerenderer/rollup-plugin"');
    expect(config).toContain('"/about",');
    expect(config).toContain("react()");
    const pkg = JSON.parse(d.files.find((f) => f.path === "package.json")!.content!);
    expect(pkg.devDependencies["@prerenderer/rollup-plugin"]).toBe("0.3.12");
    expect(pkg.devDependencies.vite).toBe("5.4.0");
    expect(hasDashes(`${d.titlePlain} ${d.whyPlain}`)).toBe(false);
  });

  it("proposes nothing when the build already prerenders, instead of adding a second renderer", async () => {
    const already = {
      ...VITE,
      "package.json": JSON.stringify({
        name: "site",
        scripts: { build: "vite-react-ssg build" },
        devDependencies: { vite: "5.4.0", "vite-react-ssg": "0.9.2" },
      }),
    };
    await expect(rendererPrerender(input(already, {}, "R001"))).resolves.toBeNull();
  });

  it("does not propose prerendering twice", () => {
    const already = `import prerender from "@prerenderer/rollup-plugin";\nexport default { plugins: [prerender({})] };\n`;
    expect(addPrerenderPlugin(already, ["/"])).toBeNull();
    expect(addPrerenderPlugin("export default {};", ["/"])).toBeNull();
  });

  it("refuses the static site fixes that cannot work on a client rendered app", async () => {
    // A 404.html file is never served: every address is rewritten to index.html.
    await expect(FIXERS.R002!(spa({}, "R002"))).rejects.toThrow(NeedsCodingAgentError);
    // One index.html cannot give each page its own title and description.
    await expect(FIXERS.R011!(spa({}, "R011"))).rejects.toThrow(NeedsCodingAgentError);
  });
});

describe("Polyglot (R010, C15)", () => {
  const files = {
    "index.html": shell("<h1>Home</h1>"),
    "about.html": shell("<h1>About</h1>"),
    "contact.html": "<html><head><title>C</title></head><body><h1>Contact</h1></body></html>",
    "de/index.html": shell("<h1>Startseite</h1>").replace('lang="en"', 'lang="de"'),
    "about.de.html": "<html><head><title>Uber uns</title></head><body><h1>Uber uns</h1></body></html>",
    "js/app.html": shell(""),
  };

  it("groups language folders and suffixed files", () => {
    const { groups, languages } = detectLanguageVersions(Object.keys(files), "", "en");
    expect(languages).toEqual(["de", "en"]);
    expect(groups.get("/")!.map((p) => `${p.lang}:${p.path}`)).toEqual(["en:/", "de:/de"]);
    expect(groups.get("/about")!.map((p) => `${p.lang}:${p.path}`)).toEqual(["en:/about", "de:/about.de"]);
    expect(groups.get("/js/app")!.map((p) => p.lang)).toEqual(["en"]);
  });

  it("adds hreflang with x-default to every version and html lang where missing", async () => {
    const d = (await polyglotHreflang(input(files, {}, "R010")))!;
    expect(d.agent).toBe("Polyglot");
    const byPath = Object.fromEntries(d.files.map((f) => [f.path, f.content!]));
    expect(d.files[0]!.path).toBe("index.html");
    expect(byPath["index.html"]).toContain(
      '<link rel="alternate" hreflang="de" href="https://studionord.example/de" />',
    );
    expect(byPath["index.html"]).toContain(
      '<link rel="alternate" hreflang="x-default" href="https://studionord.example/" />',
    );
    expect(byPath["about.de.html"]).toContain('<html lang="de"');
    expect(byPath["about.de.html"]).toContain('hreflang="en" href="https://studionord.example/about"');
    expect(byPath["contact.html"]).toContain('<html lang="en"');
    expect(byPath["contact.html"]).not.toContain("hreflang");
    expect(byPath["js/app.html"]).toBeUndefined();
  });

  it("keeps glossary terms and applies a translation into the target shell", () => {
    expect(
      glossaryFrom([
        { key: "brand_name", value: "Studio Nord", confirmed: true },
        { key: "alternate_names", value: ["Nord Studio"], confirmed: true },
        { key: "alt_names", value: ["X"], confirmed: false },
      ]),
    ).toEqual(["Studio Nord", "Nord Studio"]);
    expect(keepsGlossary("Studio Nord designs", "Studio Norden entwirft", ["Studio Nord"])).toEqual([]);
    expect(keepsGlossary("Studio Nord designs", "Das Nordstudio entwirft", ["Studio Nord"])).toEqual([
      "Studio Nord",
    ]);
    const t = parseTranslation(
      "TITLE: Uber uns | Studio Nord\nDESCRIPTION: Wer wir sind.\nHTML:\n<h1>Uber uns</h1><p>Hallo</p>",
    )!;
    const out = applyTranslation(files["de/index.html"], t, "de");
    expect(out).toContain("<title>Uber uns | Studio Nord</title>");
    expect(out).toContain("<main>\n<h1>Uber uns</h1><p>Hallo</p>\n</main>");
    expect(out).toContain('<html lang="de"');
    expect(parseTranslation("Mock answer for: x")).toBeNull();
  });
});

describe("Cartographer internal links (C03, R008)", () => {
  const files = {
    "index.html": shell('<h1>Calm interiors</h1><a href="/kitchens">Kitchens</a>'),
    "about.html": shell("<h1>About the studio</h1>"),
    "services.html": shell('<h1>Kitchen and living room design</h1><a href="/kitchens">Kitchens</a>'),
    "kitchens.html": shell("<h1>Oak kitchens</h1>"),
    "guides/oak-kitchen-care.html":
      "<html><head><title>Oak kitchen care | Studio Nord</title></head><body><main><h1>How to care for an oak kitchen</h1></main></body></html>",
    "admin/login.html": shell("<h1>Login</h1>"),
  };

  it("links the weak page from the two most similar strong pages", async () => {
    const pages = await staticPages(input(files).repo, Object.keys(files), "");
    expect(pages.some((p) => p.path.startsWith("/admin"))).toBe(false);
    const weak = pages.find((p) => p.path === "/guides/oak-kitchen-care")!;
    expect(pickLinkSources(weak, pages, "Studio Nord").map((p) => p.path)).toEqual([
      "/kitchens",
      "/services",
    ]);
    const d = (await cartographerLinks(
      input(
        files,
        {
          issue: {
            id: "i",
            ruleId: "R008",
            titlePlain: "x",
            pageUrl: `${SITE}guides/oak-kitchen-care`,
            evidence: { urls: [`${SITE}guides/oak-kitchen-care`, `${SITE}admin/login`], verified: true },
          },
        },
        "R008",
      ),
    ))!;
    expect(d.agent).toBe("Cartographer");
    expect(d.files.map((f) => f.path).sort()).toEqual(["kitchens.html", "services.html"]);
    expect(d.files[0]!.content).toContain(
      '<p data-autopilot="related">Related: <a href="/guides/oak-kitchen-care">How to care for an oak kitchen</a></p>\n</main>',
    );
    expect(d.files.every((f) => !f.content!.includes('href="/admin'))).toBe(true);
  });
});

describe("Outbound link repair (C12)", () => {
  afterEach(() => setOutboundFetch(null));
  const files = {
    "index.html": shell(
      '<p>See <a href="https://dead.example/report" rel="noopener">the report</a> and <a href="https://gone.example/x">this</a> and <a href="https://alive.example/">ok</a>.</p>',
    ),
    "notes.md": "Read [the report](https://dead.example/report).",
  };
  const external = (urls: string[]) =>
    input(
      files,
      {
        issue: {
          id: "i",
          ruleId: "R003",
          titlePlain: "x",
          pageUrl: null,
          evidence: { urls, verified: true },
        },
      },
      "R003",
    );

  it("swaps in the Wayback copy or keeps only the words, after checking the link again", async () => {
    const calls: string[] = [];
    setOutboundFetch((async (u: string | URL | Request) => {
      const url = String(u);
      calls.push(url);
      if (url.startsWith("https://archive.org/wayback/available")) {
        const target = decodeURIComponent(url.split("url=")[1]!);
        return Response.json(
          target.includes("dead.example")
            ? {
                archived_snapshots: {
                  closest: {
                    available: true,
                    status: "200",
                    url: "http://web.archive.org/web/2024/https://dead.example/report",
                  },
                },
              }
            : { archived_snapshots: {} },
        );
      }
      return new Response(null, { status: url.includes("alive") ? 200 : 404 });
    }) as typeof fetch);
    const d = (await withExternalLinks(FIXERS.R002!)(
      external(["https://dead.example/report", "https://gone.example/x", "https://alive.example/"]),
    ))!;
    expect(d.agent).toBe("Gatekeeper");
    const byPath = Object.fromEntries(d.files.map((f) => [f.path, f.content!]));
    expect(byPath["index.html"]).toContain(
      '<a href="https://web.archive.org/web/2024/https://dead.example/report" rel="noopener">the report</a>',
    );
    expect(byPath["index.html"]).toContain("and this and");
    expect(byPath["index.html"]).toContain('<a href="https://alive.example/">ok</a>');
    expect(byPath["notes.md"]).toBe(
      "Read [the report](https://web.archive.org/web/2024/https://dead.example/report).",
    );
    expect(calls.every((c) => !c.includes("studionord"))).toBe(true);
  });

  it("dispatches R003 by evidence and replaces links in markdown", async () => {
    let internal = 0;
    const fake = async () => {
      internal++;
      return null;
    };
    await withExternalLinks(fake)(external([`${SITE}old-page`, "https://dead.example/report"]));
    expect(internal).toBe(1);
    setOutboundFetch((async () => new Response(null, { status: 200 })) as typeof fetch);
    expect(await gatekeeperOutbound(external(["https://dead.example/report"]))).toBeNull();
    expect(replaceDeadLink('<a href="https://x.example/a/">A</a>', "https://x.example/a", null)).toEqual({
      text: "A",
      count: 1,
    });
  });
});

describe("Title experiments (C16)", () => {
  const now = new Date("2026-11-28T06:00:00Z");
  const day = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString().slice(0, 10);
  const rows: GscRow[] = [
    { date: day(3), page: "https://a.example/services", clicks: 2, impressions: 400 },
    { date: day(3), page: "https://a.example/about", clicks: 30, impressions: 300 },
    { date: day(4), page: "https://a.example/", clicks: 50, impressions: 500 },
    { date: day(5), page: "https://a.example/contact", clicks: 1, impressions: 100 },
    { date: day(40), page: "https://a.example/old", clicks: 0, impressions: 9000 },
  ];

  it("picks pages with 200+ impressions and a click rate below the median", () => {
    const r = pickTitleCandidates(rows, now);
    expect(r.medianCtr).toBeCloseTo(0.055, 5);
    expect(r.candidates.map((c) => c.page)).toEqual(["https://a.example/services"]);
    expect(pickTitleCandidates(rows, now, { exclude: ["https://a.example/services"] }).candidates).toEqual(
      [],
    );
  });

  it("waits 28 days, then keeps a winner or reverts", () => {
    const startedAt = new Date("2026-10-01T00:00:00Z");
    const page = "https://a.example/services";
    const at = (d: string, clicks: number, impressions: number): GscRow => ({
      date: d,
      page,
      clicks,
      impressions,
    });
    const before = [at("2026-09-10", 4, 400), at("2026-09-20", 4, 400)];
    expect(
      decideExperiment({ page, startedAt, now: new Date("2026-10-20T00:00:00Z"), rows: before }),
    ).toEqual({ action: "wait", daysLeft: 9 });
    const end = new Date(startedAt.getTime() + EXPERIMENT_DAYS * 86_400_000);
    const win = decideExperiment({ page, startedAt, now: end, rows: [...before, at("2026-10-05", 20, 500)] });
    expect(win).toMatchObject({ action: "keep", kept: true, ctrBefore: 0.01, ctrAfter: 0.04 });
    const lose = decideExperiment({ page, startedAt, now: end, rows: [...before, at("2026-10-05", 2, 500)] });
    expect(lose).toMatchObject({ action: "revert", kept: false, ctrAfter: 0.004 });
    const thin = decideExperiment({ page, startedAt, now: end, rows: [...before, at("2026-10-05", 5, 50)] });
    expect(thin).toMatchObject({ action: "revert", kept: false });
  });

  it("falls back to a plain variant from the topic", () => {
    expect(templateTitle("services", "Studio Nord", "services")).toBe("services | Studio Nord");
    expect(templateTitle("Services", "Studio Nord", "Services | Studio Nord")).toBe("Studio Nord: Services");
  });
});
