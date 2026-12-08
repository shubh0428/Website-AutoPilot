import { describe, expect, it } from "vitest";
import type { PageSection } from "@autopilot/core";
import {
  bandRows,
  bandShape,
  defaultMark,
  isStructuralBand,
  moveKey,
  nextAddedKey,
  walkOf,
} from "./brief-state";

/**
 * The structural rule is the one piece of this flow that decides something on the client's behalf,
 * so it is tested against bands built the way the crawler builds them: measured, never named. The
 * names below are deliberately ordinary, because the rule must not be reading them.
 */

const band = (over: Partial<PageSection> = {}): PageSection => ({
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

/** First on the page, a row of short labels, nowhere to put a picture. */
const menuLike = band({
  key: "s1",
  name: "the menu",
  namedFrom: "label",
  order: 1,
  text: "Home About Us Services Projects Contact",
  imageSlots: 0,
});

/** Last on the page, a small logo, addresses and a row of labels. */
const footerLike = band({
  key: "s12",
  name: "the footer",
  namedFrom: "label",
  order: 12,
  text: "Cornelian Executive Interiors Ltd Unit 4 Trafford Park Manchester Home About Services Projects Contact Privacy Policy Terms Registered in England 09876543.",
  images: [{ src: "https://example.test/logo.svg", alt: "", width: 180, height: 48, bytes: 4000 }],
  imageSlots: 1,
});

/** First on the page, one big picture behind a short line of words. */
const openingLike = band({
  key: "s2",
  name: "Executive Interiors Built Around How You Work",
  namedFrom: "heading",
  order: 1,
  text: "Executive Interiors Built Around How You Work. Book a visit to our Manchester workshop.",
  headings: ["Executive Interiors Built Around How You Work"],
  images: [{ src: "https://example.test/room.jpg", alt: "", width: 1600, height: 900, bytes: 240_000 }],
  imageSlots: 1,
});

/** In the middle of the page, prose and a picture beside it. */
const contentLike = band({
  key: "s5",
  name: "What we do",
  namedFrom: "heading",
  order: 5,
  text: "We design, make and fit boardrooms, reception areas and private offices for businesses across the north of England. Every piece is made in our own workshop, so the timber, the finish and the fit are ours from first drawing to handover. Most projects take six to ten weeks.",
  headings: ["What we do"],
  images: [{ src: "https://example.test/bench.jpg", alt: "", width: 1200, height: 800, bytes: 180_000 }],
  imageSlots: 1,
});

const page = [menuLike, openingLike, contentLike, footerLike];

describe("Measuring a band", () => {
  it("counts the words, the capitals, the full stops and the biggest picture", () => {
    const shape = bandShape(openingLike);
    expect(shape.words).toBe(14);
    expect(shape.fullStops).toBe(2);
    expect(shape.biggestPicturePx).toBe(1600);
    expect(shape.capitalShare).toBeGreaterThan(0.5);
  });

  it("reports nothing rather than guessing when a band has no words and no pictures", () => {
    expect(bandShape(band())).toEqual({
      words: 0,
      capitalShare: 0,
      fullStops: 0,
      biggestPicturePx: 0,
    });
  });
});

describe("Which bands are furniture", () => {
  it("leaves a band of short labels with nowhere for a picture alone", () => {
    expect(isStructuralBand(menuLike, page)).toBe(true);
    expect(defaultMark(menuLike, page)).toBe("leave");
  });

  it("leaves the band at the end of the page that reads as a row of labels alone", () => {
    expect(isStructuralBand(footerLike, page)).toBe(true);
  });

  it("briefs the opening band, because its picture is big enough to be part of the story", () => {
    expect(isStructuralBand(openingLike, page)).toBe(false);
    expect(defaultMark(openingLike, page)).toBe("brief");
  });

  it("briefs a band of prose in the middle of the page", () => {
    expect(isStructuralBand(contentLike, page)).toBe(false);
  });

  it("briefs a short quotation, because two full stops are sentences and not labels", () => {
    const quote = band({
      key: "s7",
      order: 7,
      text: "They finished a week early. We would have them back tomorrow.",
    });
    expect(isStructuralBand(quote, [...page, quote])).toBe(false);
  });

  it("never treats a band that expects several pictures as furniture", () => {
    const gallery = band({ key: "s11", order: 12, text: "Our Work Recent Projects", imageSlots: 6 });
    expect(isStructuralBand(gallery, [...page, gallery])).toBe(false);
  });

  it("briefs a row of labels that sits in the middle of the page and has room for a picture", () => {
    const middle = band({ key: "s6", order: 6, text: "Boardrooms Reception Private Offices", imageSlots: 1 });
    expect(isStructuralBand(middle, [...page, middle])).toBe(false);
  });

  it("offers a band written without capital letters for briefing rather than leaving it alone", () => {
    const noCapitals = band({
      key: "s4",
      order: 1,
      text: "設計 施工 お問い合わせ 会社概要 プロジェクト 採用情報 アクセス 営業時間 お知らせ 事例紹介 よくある質問",
      imageSlots: 1,
    });
    expect(isStructuralBand(noCapitals, [...page, noCapitals])).toBe(false);
  });
});

describe("The band list", () => {
  const plan = { bandOrder: [], addedBands: [] };

  it("starts in the order the crawler found, marked as the rule says", () => {
    const rows = bandRows(page, plan, {});
    expect(rows.map((r) => r.key)).toEqual(["s1", "s2", "s5", "s12"]);
    expect(rows.map((r) => r.mark)).toEqual(["leave", "brief", "brief", "leave"]);
    expect(walkOf(rows).map((s) => s.key)).toEqual(["s2", "s5"]);
  });

  it("lets the client's own mark beat ours", () => {
    const rows = bandRows(page, plan, {
      s1: { copy: null, images: [], motion: null, skipped: false, prefilled: [], mark: "brief" },
    });
    expect(rows[0]?.mark).toBe("brief");
    expect(walkOf(rows).map((s) => s.key)).toEqual(["s1", "s2", "s5"]);
  });

  it("follows the saved order and leaves out a band the client removed", () => {
    const rows = bandRows(page, { bandOrder: ["s5", "s2"], addedBands: [] }, {});
    expect(rows.map((r) => r.key)).toEqual(["s5", "s2"]);
  });

  it("walks a band the client added like any other, with no words of its own", () => {
    const rows = bandRows(
      page,
      { bandOrder: ["s2", "added-1"], addedBands: [{ key: "added-1", name: "Where to find us", sectionType: null }] },
      {},
    );
    expect(rows[1]).toMatchObject({ key: "added-1", added: true, mark: "brief" });
    expect(rows[1]?.section.text).toBe("");
    expect(rows[1]?.section.imageSlots).toBe(1);
  });
});

describe("Changing the order", () => {
  it("moves a band up and down", () => {
    expect(moveKey(["a", "b", "c"], "c", -1)).toEqual(["a", "c", "b"]);
    expect(moveKey(["a", "b", "c"], "a", 1)).toEqual(["b", "a", "c"]);
  });

  it("leaves the order alone at the top and at the bottom", () => {
    expect(moveKey(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(moveKey(["a", "b"], "b", 1)).toEqual(["a", "b"]);
    expect(moveKey(["a", "b"], "z", 1)).toEqual(["a", "b"]);
  });

  it("gives a new band a key nothing else is using", () => {
    expect(nextAddedKey(["s1", "s2"])).toBe("added-1");
    expect(nextAddedKey(["s1", "added-1", "added-2"])).toBe("added-3");
  });
});
