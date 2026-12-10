import { describe, expect, it } from "vitest";
import { coverPrompt, type CoverBrief } from "./imagesmith";

const brief = (over: Partial<CoverBrief> = {}): CoverBrief => ({
  title: "How long does a turnkey interior project take",
  topic: "turnkey interior project timeline",
  voice: { tone: "calm, precise, confident", audience: "homeowners planning a turnkey interior" },
  colour: { name: "burnt orange", primary: "#C1511C" },
  brand: "Cornelian Executive Interiors",
  ...over,
});

describe("the picture brief", () => {
  it("carries the client's own words rather than anything we chose for them", () => {
    const p = coverPrompt(brief());
    expect(p).toContain("calm, precise, confident");
    expect(p).toContain("homeowners planning a turnkey interior");
    expect(p).toContain("burnt orange");
    expect(p).toContain("#C1511C");
    expect(p).toContain("Cornelian Executive Interiors");
    expect(p).toContain("turnkey interior project timeline");
  });

  it("asks for no words in the picture, because models spell badly", () => {
    const p = coverPrompt(brief()).toLowerCase();
    for (const banned of ["words", "letters", "captions", "logos", "watermarks"])
      expect(p, `the brief should rule out ${banned}`).toContain(banned);
  });

  it("rules out the things that would cheapen a premium client", () => {
    const p = coverPrompt(brief()).toLowerCase();
    for (const banned of ["cartoon", "joke", "stock photography", "thumbs up"])
      expect(p, `the brief should rule out ${banned}`).toContain(banned);
  });

  it("works for a client whose brand kit is empty", () => {
    const p = coverPrompt(brief({ voice: null, colour: null }));
    expect(p).toContain("turnkey interior project timeline");
    // No stray label left behind where a missing field used to be.
    expect(p).not.toMatch(/undefined|null|: *\n/);
  });

  // The whole point of building the brief from the client's own kit: a second client in a different
  // trade gets a brief about their trade, with no change to this code.
  it("says nothing about any particular trade of its own accord", () => {
    const other = coverPrompt(
      brief({
        title: "What a roof survey covers",
        topic: "roof survey scope",
        voice: { tone: "plain and direct", audience: "landlords with older buildings" },
        colour: { name: "slate", primary: "#2F4858" },
        brand: "Northgate Roofing",
      }),
    );
    expect(other).toContain("roof survey scope");
    expect(other).toContain("landlords with older buildings");
    expect(other).not.toContain("interior");
    expect(other).not.toContain("Cornelian");
  });
});
