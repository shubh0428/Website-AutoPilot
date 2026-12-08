// Deciding what actually gets built, from three separate sources that must never overrule each other
// by accident:
//
//   the crawl   decides which bands exist and the order they run in
//   the Brain   decides how each band should be treated, by classifying it into a section type
//   the brief   decides what each band says, what pictures it holds and how it moves
//
// Keeping them apart is the point. A band the crawler found is never dropped because the Brain could
// not classify it, and an answer the client gave is never discarded because the Brain had an opinion.

import type {
  AddedBand,
  BandPlan,
  PageSection,
  PageStructure,
  SectionBrief,
} from "@autopilot/core";

export interface SectionTypeRow {
  id: string;
  name: string;
  purpose: string;
}

/**
 * Classifies one crawled band into one of the Design Brain's section types.
 *
 * Matched on the words of the type's own name and purpose, so the list in the database decides this
 * and the code knows nothing about any particular kind of section. A band that matches nothing is
 * returned as null, which is a valid answer and gets a plain treatment rather than being dropped.
 */
export const classifyBand = (
  band: PageSection,
  types: SectionTypeRow[],
): { sectionType: string | null; classifiedBy: BandPlan["classifiedBy"] } => {
  const words = (s: string) =>
    s
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 3);

  const haystack = new Set([
    ...words(band.name),
    ...words(band.headings.join(" ")),
    ...words(band.text.slice(0, 300)),
  ]);

  let best: { id: string; score: number } | null = null;
  for (const type of types) {
    // The type's own name is worth more than its description, which is prose and matches loosely.
    const nameHits = words(type.name).filter((w) => haystack.has(w)).length * 3;
    const idHits = type.id.split("_").filter((w) => w.length > 3 && haystack.has(w)).length * 3;
    const purposeHits = words(type.purpose).filter((w) => haystack.has(w)).length;
    const score = nameHits + idHits + purposeHits;
    if (score > 0 && (!best || score > best.score)) best = { id: type.id, score };
  }

  // A weak match on prose alone is worse than admitting we do not know.
  if (best && best.score >= 3)
    return { sectionType: best.id, classifiedBy: band.headings.length > 0 ? "heading" : "shape" };

  // Nothing in the words. Fall back to the shape of the band, still through the type list rather
  // than through any name written here.
  const byShape = (needle: string) =>
    types.find((t) => `${t.id} ${t.name}`.toLowerCase().includes(needle))?.id ?? null;
  if (band.images.length >= 3) {
    const grid = byShape("gallery") ?? byShape("grid");
    if (grid) return { sectionType: grid, classifiedBy: "shape" };
  }
  if (band.order === 1) {
    const opener = byShape("hero");
    if (opener) return { sectionType: opener, classifiedBy: "shape" };
  }
  return { sectionType: null, classifiedBy: "none" };
};

export interface PlanInput {
  page: PageStructure;
  types: SectionTypeRow[];
  /** The order the client put the bands in. Empty means the order the crawler found them. */
  bandOrder: string[];
  /** Bands the client asked for that are not on the site today. */
  addedBands: AddedBand[];
  /** What the client said, keyed by band. */
  answers: Record<string, SectionBrief>;
}

/**
 * Builds the running order for a page.
 *
 * Every band the crawler found appears exactly once unless the client removed it. A band the client
 * added appears where they put it. Nothing is dropped for want of a classification, and a brief
 * answer always travels with its band.
 */
export const planBands = (input: PlanInput): BandPlan[] => {
  const { page, types, bandOrder, addedBands, answers } = input;
  const crawled = new Map(page.sections.map((s) => [s.key, s]));
  const added = new Map(addedBands.map((b) => [b.key, b]));

  // The client's order when they set one, otherwise the order on the page, with any band they added
  // but did not place appended so it can never go missing.
  const ordered = bandOrder.length > 0 ? bandOrder.filter((k) => crawled.has(k) || added.has(k)) : [];
  const keys =
    ordered.length > 0
      ? [...ordered, ...addedBands.map((b) => b.key).filter((k) => !ordered.includes(k))]
      : [...page.sections.map((s) => s.key), ...addedBands.map((b) => b.key)];

  return keys.map((key, index) => {
    const band = crawled.get(key) ?? null;
    const custom = added.get(key) ?? null;
    const brief = answers[key] ?? null;
    // A band is kept as it is when the client said so, either by skipping it or by marking it.
    const keepAsIs = Boolean(brief?.skipped || brief?.mark === "leave");

    if (custom) {
      return {
        key,
        name: custom.name,
        order: index + 1,
        sectionType: custom.sectionType,
        classifiedBy: custom.sectionType ? ("client" as const) : ("none" as const),
        current: null,
        brief,
        keepAsIs: false,
      };
    }

    if (!band) {
      // Should not happen, but a key with nothing behind it is reported rather than silently lost.
      return {
        key,
        name: key,
        order: index + 1,
        sectionType: null,
        classifiedBy: "none" as const,
        current: null,
        brief,
        keepAsIs,
      };
    }

    const { sectionType, classifiedBy } = classifyBand(band, types);
    return { key, name: band.name, order: index + 1, sectionType, classifiedBy, current: band, brief, keepAsIs };
  });
};

/** What the client asked for, written into the instruction for one band. */
export const briefInstruction = (plan: BandPlan): string => {
  if (plan.keepAsIs)
    return "The client asked to keep this part exactly as it is. Reproduce what is there now, in the new style, and change nothing about what it says.";

  const brief = plan.brief;
  if (!brief) return "The client did not say anything about this part. Write it to suit the page.";

  const lines: string[] = [];
  const copy = brief.copy;
  if (copy?.headline) lines.push(`Main line, in the client's own words: ${copy.headline}`);
  if (copy?.body) lines.push(`What it should say underneath: ${copy.body}`);
  if (copy?.toneWords?.length) lines.push(`How it should feel: ${copy.toneWords.join(", ")}`);
  if (copy?.rawOnly && copy.raw) lines.push(`What the client said, in full: ${copy.raw}`);
  if (copy?.imageRequest) lines.push(`About the pictures: ${copy.imageRequest}`);
  if (brief.motion) lines.push(`How it should move: ${brief.motion.replace(/_/g, " ")}`);
  if (brief.images?.length) {
    const keep = brief.images.filter((i) => i.source === "keep").length;
    if (keep > 0) lines.push(`${keep} of the pictures here are staying exactly as they are.`);
  }

  return lines.length > 0
    ? lines.join("\n")
    : "The client did not say anything about this part. Write it to suit the page.";
};
