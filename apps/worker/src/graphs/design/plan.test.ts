import { describe, expect, it } from "vitest";
import type { PageSection, PageStructure, SectionBrief } from "@autopilot/core";
import { briefInstruction, classifyBand, planBands, type SectionTypeRow } from "./plan";

// The real list, as it is seeded. Nothing in the code may know what is in it.
const TYPES: SectionTypeRow[] = [
  { id: "hero", name: "Hero", purpose: "The first screen: who you are and what to do next." },
  { id: "gallery", name: "Gallery", purpose: "Let the work speak, with real photographs." },
  { id: "testimonials", name: "Testimonials", purpose: "Other people saying it, which beats saying it yourself." },
  { id: "contact_form", name: "Contact form", purpose: "The shortest honest path to an enquiry." },
  { id: "footer", name: "Footer", purpose: "Everything else, findable." },
  { id: "pricing_table", name: "Pricing table", purpose: "What it costs and what is included." },
];

const band = (over: Partial<PageSection>): PageSection => ({
  key: "s1",
  name: "a block of words",
  namedFrom: "shape",
  selector: "main > :nth-child(1)",
  order: 1,
  text: "",
  headings: [],
  images: [],
  hasMotion: false,
  imageSlots: 0,
  ...over,
});

const page = (sections: PageSection[]): PageStructure => ({
  url: "https://example.com/",
  path: "/",
  title: "A page",
  pageType: "home",
  navOrder: 0,
  sections,
  crawledAt: "2026-12-08T00:00:00Z",
});

const answer = (over: Partial<SectionBrief> = {}): SectionBrief => ({
  copy: null,
  images: [],
  motion: null,
  skipped: false,
  prefilled: [],
  ...over,
});

describe("classifying a band into a section type", () => {
  it("matches on the words of the type's own name", () => {
    const result = classifyBand(band({ name: "What our clients say", headings: ["Testimonials"] }), TYPES);
    expect(result.sectionType).toBe("testimonials");
  });

  it("recognises a band of photographs by its shape when the words give nothing", () => {
    const pictures = [1, 2, 3, 4].map(() => ({ src: "x", alt: "", width: null, height: null, bytes: null }));
    const result = classifyBand(band({ name: "a set of pictures", order: 4, images: pictures }), TYPES);
    expect(result.sectionType).toBe("gallery");
    expect(result.classifiedBy).toBe("shape");
  });

  it("treats the first band of a page as the opener when nothing else fits", () => {
    expect(classifyBand(band({ order: 1, name: "a block of words" }), TYPES).sectionType).toBe("hero");
  });

  it("admits it does not know rather than forcing a weak match", () => {
    const result = classifyBand(band({ order: 7, name: "a block of words", text: "zzz" }), TYPES);
    expect(result.sectionType).toBeNull();
    expect(result.classifiedBy).toBe("none");
  });

  it("works against a list it has never seen, with no type at all", () => {
    expect(classifyBand(band({ order: 3 }), []).sectionType).toBeNull();
  });
});

describe("planning what gets built", () => {
  const three = [band({ key: "s1", order: 1 }), band({ key: "s2", order: 2 }), band({ key: "s3", order: 3 })];

  it("keeps every band the crawler found, in the order it found them", () => {
    const plan = planBands({ page: page(three), types: TYPES, bandOrder: [], addedBands: [], answers: {} });
    expect(plan.map((b) => b.key)).toEqual(["s1", "s2", "s3"]);
    expect(plan.map((b) => b.order)).toEqual([1, 2, 3]);
  });

  it("follows the order the client set", () => {
    const plan = planBands({ page: page(three), types: TYPES, bandOrder: ["s3", "s1", "s2"], addedBands: [], answers: {} });
    expect(plan.map((b) => b.key)).toEqual(["s3", "s1", "s2"]);
  });

  it("leaves out a band the client removed", () => {
    const plan = planBands({ page: page(three), types: TYPES, bandOrder: ["s1", "s3"], addedBands: [], answers: {} });
    expect(plan.map((b) => b.key)).toEqual(["s1", "s3"]);
  });

  it("builds a band the client added that is not on the site", () => {
    const plan = planBands({
      page: page(three),
      types: TYPES,
      bandOrder: ["s1", "new1", "s2", "s3"],
      addedBands: [{ key: "new1", name: "what it costs", sectionType: "pricing_table" }],
      answers: {},
    });
    expect(plan[1]!.key).toBe("new1");
    expect(plan[1]!.sectionType).toBe("pricing_table");
    expect(plan[1]!.classifiedBy).toBe("client");
    expect(plan[1]!.current).toBeNull();
  });

  it("never loses a band the client added but did not place", () => {
    const plan = planBands({
      page: page(three),
      types: TYPES,
      bandOrder: ["s1", "s2", "s3"],
      addedBands: [{ key: "new1", name: "what it costs", sectionType: null }],
      answers: {},
    });
    expect(plan.map((b) => b.key)).toContain("new1");
  });

  it("never drops a band just because nothing classified it", () => {
    const plan = planBands({
      page: page([band({ key: "s1", order: 1 }), band({ key: "s2", order: 9, name: "zzz", text: "zzz" })]),
      types: TYPES,
      bandOrder: [],
      addedBands: [],
      answers: {},
    });
    expect(plan).toHaveLength(2);
    expect(plan[1]!.sectionType).toBeNull();
  });

  it("carries the client's answer with its band", () => {
    const plan = planBands({
      page: page(three),
      types: TYPES,
      bandOrder: [],
      addedBands: [],
      answers: { s2: answer({ motion: "fade_up" }) },
    });
    expect(plan[1]!.brief?.motion).toBe("fade_up");
    expect(plan[0]!.brief).toBeNull();
  });

  it("marks a band the client chose to leave alone", () => {
    const plan = planBands({
      page: page(three),
      types: TYPES,
      bandOrder: [],
      addedBands: [],
      answers: { s1: answer({ skipped: true }), s2: answer({ mark: "leave" }) },
    });
    expect(plan[0]!.keepAsIs).toBe(true);
    expect(plan[1]!.keepAsIs).toBe(true);
    expect(plan[2]!.keepAsIs).toBe(false);
  });
});

describe("what the client asked for, turned into an instruction", () => {
  const one = (answers: Record<string, SectionBrief>) =>
    planBands({ page: page([band({ key: "s1" })]), types: TYPES, bandOrder: [], addedBands: [], answers })[0]!;

  it("says to keep a band exactly as it is", () => {
    expect(briefInstruction(one({ s1: answer({ skipped: true }) }))).toContain("exactly as it is");
  });

  it("passes the client's own words through", () => {
    const text = briefInstruction(
      one({
        s1: answer({
          copy: {
            headline: "Homes built around how you live",
            body: "We design and build.",
            toneWords: ["calm", "confident"],
            imageRequest: "A finished living room.",
            motionRequest: null,
            rawOnly: false,
            raw: null,
          },
          motion: "fade_up",
        }),
      }),
    );
    expect(text).toContain("Homes built around how you live");
    expect(text).toContain("We design and build.");
    expect(text).toContain("calm, confident");
    expect(text).toContain("A finished living room.");
    expect(text).toContain("fade up");
  });

  it("keeps what they said in full when it could not be structured", () => {
    const text = briefInstruction(
      one({
        s1: answer({
          copy: {
            headline: "",
            body: "",
            toneWords: [],
            imageRequest: null,
            motionRequest: null,
            rawOnly: true,
            raw: "make it feel like walking into a finished home",
          },
        }),
      }),
    );
    expect(text).toContain("walking into a finished home");
  });

  it("says plainly when the client said nothing", () => {
    expect(briefInstruction(one({}))).toContain("did not say anything");
  });
});
