import { describe, expect, it } from "vitest";
import { parseBuilt, sectionAsk, staticBrief, wrapPage } from "./build-html";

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

describe("the brief that every section shares", () => {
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
      colourTokens: { primary: "#39322d", accent: "#d4632b" },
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
  const brief = () =>
    staticBrief(context as unknown as Parameters<typeof staticBrief>[0], "calm", facts);

  it("states the brand it may not go outside", () => {
    expect(brief()).toContain("#39322d");
    expect(brief()).toContain("Cormorant Garamond");
  });

  it("allows lighter and darker versions, which is what a designer actually uses", () => {
    expect(brief()).toContain("lighter and darker versions");
  });

  it("forbids inventing anything about the business", () => {
    expect(brief()).toContain("Never invent a fact");
  });

  it("passes the client's real words through as untrusted data", () => {
    expect(brief()).toContain("<untrusted");
    expect(brief()).toContain("We design and build complete interiors.");
  });

  it("carries the banned giveaways from the chosen direction", () => {
    expect(brief()).toContain("Purple to blue gradients");
  });

  it("carries the reply format, so each section does not have to restate it", () => {
    expect(brief()).toContain("<<<CSS>>>");
    expect(brief()).toContain("<<<END>>>");
  });
});

describe("the short ask for one section", () => {
  const section = {
    order: 1,
    sectionType: "hero",
    copyGoal: "Say who this is for.",
    requiredContent: "A real finished room.",
    seoNotes: "The single h1 lives here.",
  };

  it("asks the first section for the only h1", () => {
    expect(sectionAsk(section, undefined, [])).toContain("only h1");
  });

  it("tells a later section never to add a second h1", () => {
    expect(sectionAsk({ ...section, order: 4, sectionType: "gallery" }, undefined, ["hero"])).toContain(
      "Never a second h1",
    );
  });

  it("tells a later section what has already been written above it", () => {
    expect(sectionAsk({ ...section, order: 3 }, undefined, ["hero", "trust_bar"])).toContain(
      "hero, trust_bar",
    );
  });

  it("stays short, because only this part is paid for on every section", () => {
    expect(sectionAsk(section, undefined, []).length).toBeLessThan(700);
  });
});
