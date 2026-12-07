import { describe, expect, it } from "vitest";
import { parseBuilt, sectionPrompt, wrapPage } from "./build-html";

describe("reading the model's reply", () => {
  it("reads a well formed reply", () => {
    const built = parseBuilt(`<<<CSS>>>
body { color: #39322d; }
<<<HTML>>>
<main><h1>Interior design in Noida</h1></main>
<<<END>>>`);
    expect(built.css).toBe("body { color: #39322d; }");
    expect(built.html).toBe("<main><h1>Interior design in Noida</h1></main>");
  });

  it("ignores anything the model says around the blocks", () => {
    const built = parseBuilt(`Here is the page you asked for.
<<<CSS>>>
h1 { font-size: 3rem; }
<<<HTML>>>
<main><h1>Hello</h1></main>
<<<END>>>
I hope that works.`);
    expect(built.html).toBe("<main><h1>Hello</h1></main>");
    expect(built.css).toBe("h1 { font-size: 3rem; }");
  });

  it("keeps quotes and angle brackets that would have broken JSON", () => {
    const built = parseBuilt(`<<<CSS>>>
a::after { content: "\\201C"; }
<<<HTML>>>
<main><h1 class="hero">A "quoted" heading</h1></main>
<<<END>>>`);
    expect(built.html).toContain(`A "quoted" heading`);
  });

  it("accepts a reply whose closing marker never arrived but which ends on a closed tag", () => {
    const built = parseBuilt(`<<<CSS>>>
body { margin: 0; }
<<<HTML>>>
<main><h1>Still complete</h1></main>`);
    expect(built.html).toBe("<main><h1>Still complete</h1></main>");
  });

  it("refuses a reply that was cut off in the middle of the page", () => {
    expect(() =>
      parseBuilt(`<<<CSS>>>
body { margin: 0; }
<<<HTML>>>
<main><h1>Half a page</h1><section class="gal`),
    ).toThrow(/cut off/);
  });

  it("refuses a reply in the wrong shape", () => {
    expect(() => parseBuilt(`{"html": "<main></main>", "css": ""}`)).toThrow(/format/);
  });

  it("refuses a reply with no markup at all", () => {
    expect(() => parseBuilt(`<<<CSS>>>\nbody {}\n<<<HTML>>>\n\n<<<END>>>`)).toThrow(/no markup/);
  });
});

describe("wrapping the page", () => {
  it("builds a document that stands on its own", () => {
    const page = wrapPage({ html: "<main><h1>Hi</h1></main>", css: "body{margin:0}" }, "Cornelian");
    expect(page).toContain("<!doctype html>");
    expect(page).toContain('<meta name="viewport"');
    expect(page).toContain("<style>body{margin:0}</style>");
    expect(page).toContain("<title>Cornelian</title>");
  });
});

describe("the instruction given for one section", () => {
  const context = {
    industry: {
      id: "interior_design",
      name: "Interior design and architecture",
      subIndustries: [],
      audience: "Homeowners planning a full fit out.",
      buyingTrigger: "Handover of a new flat.",
      trustSignals: ["Real finished project photos"],
      bestDirections: ["calm_luxury"],
    },
    directions: [
      {
        direction: {
          id: "calm_luxury",
          name: "Calm Luxury",
          summary: "Quiet confidence.",
          typePairing: "One serif, one sans.",
          colourApproach: "Near neutral.",
          spacingDensity: "Generous.",
          imageTreatment: "Real photography.",
          dials: { variance: 3, motion: 2, density: 2 },
          allowedPatternFamilies: [],
          bannedTells: ["Purple to blue gradients"],
        },
        reason: "",
      },
    ],
    brandKit: {
      siteId: "s1",
      logoPaths: [],
      colourTokens: { primary: "#39322d" },
      fonts: { heading: "Cormorant Garamond", body: "Plus Jakarta Sans" },
      toneOfVoice: "Warm and confident.",
      imageryRules: [],
      motionLevel: 0 as const,
      dos: [],
      donts: [],
      approved: true,
    },
    blueprint: null,
    patterns: [],
    bannedTells: [],
    skillExcerpts: [],
  };
  const facts = {
    businessName: "Cornelian Interiors",
    pageTitle: "Cornelian Interiors",
    headings: ["Interiors built around you"],
    paragraphs: ["We design and build complete interiors."],
    images: [],
    links: [],
  };
  const section = {
    order: 1,
    sectionType: "hero",
    copyGoal: "Say who this is for.",
    requiredContent: "A real finished room.",
    seoNotes: "The single h1 lives here.",
  };

  const prompt = (over: Partial<typeof section> = {}, earlier: string[] = []) =>
    // The context type is structural; this is the shape getDesignContext returns.
    sectionPrompt(
      context as unknown as Parameters<typeof sectionPrompt>[0],
      "calm",
      { ...section, ...over },
      "hero_image_statement",
      facts,
      earlier,
    );

  it("asks the first section for the only h1, and later sections never to add one", () => {
    expect(prompt()).toContain("only h1");
    expect(prompt({ order: 4, sectionType: "gallery" }, ["hero"])).toContain("Never a second h1");
  });

  it("states the brand it may not go outside", () => {
    const p = prompt();
    expect(p).toContain("#39322d");
    expect(p).toContain("Cormorant Garamond");
    expect(p).toContain("Plus Jakarta Sans");
  });

  it("forbids inventing anything about the business", () => {
    expect(prompt()).toContain("Never invent a fact");
  });

  it("passes the client's real words through as untrusted data", () => {
    expect(prompt()).toContain("<untrusted");
    expect(prompt()).toContain("We design and build complete interiors.");
  });

  it("carries the banned giveaways from the chosen direction", () => {
    expect(prompt()).toContain("Purple to blue gradients");
  });

  it("tells a later section what has already been written above it", () => {
    expect(prompt({ order: 3 }, ["hero", "trust_bar"])).toContain("hero, trust_bar");
  });
});
