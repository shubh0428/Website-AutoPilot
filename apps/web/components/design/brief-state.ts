// The shapes and the arithmetic behind the briefing flow.
//
// Pure on purpose: no React, no database, no network. The server actions and the cards both read
// these rules, so what the warning says on the card is what the saved brief actually means.
//
// Nothing here names an industry, a page or a section. Every value comes from the crawled structure
// or from the Design Brain row that was read for this site.

import {
  MOTION_OPTIONS,
  type AddedBand,
  type BandMark,
  type MotionChoice,
  type MotionMeta,
  type PageBrief,
  type PageSection,
  type SectionBrief,
  type SectionCopy,
  type SlotChoice,
} from "@autopilot/core";

// ---------------------------------------------------------------------------------------------------------
// What the flow is given
// ---------------------------------------------------------------------------------------------------------

/** One of the three styles offered before any question is asked, as the Design Brain holds it. */
export interface DirectionOption {
  id: string;
  name: string;
  summary: string;
  typePairing: string;
  colourApproach: string;
  spacingDensity: string;
  imageTreatment: string;
  variance: number;
  motion: number;
  density: number;
  /** Why this one is in front of the client, in plain words. */
  reason: string;
}

export type AssetSourceKind = "uploaded" | "existing" | "generated";

/** A picture in the site's library, ready to show. The link is signed and expires. */
export interface AssetView {
  id: string;
  source: AssetSourceKind;
  url: string | null;
  alt: string;
  width: number | null;
  height: number | null;
  bytes: number | null;
  prompt: string | null;
}

/** Where a filled in field came from, so the badge on it can be honest. */
export type PrefillOrigin = "profile" | "page";

/** What we filled in for one section before the client answered anything. */
export interface SectionPrefill {
  copy: SectionCopy;
  motion: MotionChoice | null;
  /** Field names, matching FIELD below, so the card can mark ours apart from theirs. */
  fields: string[];
  origin: Record<string, PrefillOrigin>;
  /**
   * What an empty field asks instead. A field we had nothing good for is left empty on purpose, and
   * the question in it is built from the band's own name, so the client knows what to write.
   */
  placeholders?: Record<string, string>;
}

/** Whether the picture features can run, and where the key is typed in if they cannot. */
export interface ImageKeyAccess {
  saved: boolean;
  href: string;
  reason: string;
}

/** What a run of this page is likely to cost, and whether that figure was measured here. */
export interface CostEstimate {
  usd: number;
  measured: boolean;
  runs: number;
}

/** Everything the flow needs, loaded in one round trip so the skeleton has one thing to wait for. */
export interface BriefFlowData {
  brief: PageBrief;
  directions: DirectionOption[];
  prefill: Record<string, SectionPrefill>;
  assets: AssetView[];
  imageKey: ImageKeyAccess;
  cost: CostEstimate;
  /** False when the words we are given cannot be turned into fields, so the flow says so up front. */
  canStructure: boolean;
  /** False when the Design Brain has no profile for this industry and page type, so nothing is prefilled. */
  prefillFound: boolean;
  /** The Design Brain's own kinds of band, so a band the client adds can be one of them. */
  sectionTypes: { id: string; name: string }[];
}

/** What every server action in this flow answers with. A failure is always a sentence to show. */
export type BriefResult<T> = { ok: true; data: T } | { ok: false; error: string };

/** What the picture maker is told about the band it is making a picture for. */
export interface GenerateImageInput {
  path: string;
  sectionName: string;
  sectionText: string;
  request: string;
  width: number;
  height: number;
  /** Which attempt this is, so pressing it again gives a different composition. */
  variation: number;
}

// ---------------------------------------------------------------------------------------------------------
// Field names, used by prefill marks and by the edit that clears them
// ---------------------------------------------------------------------------------------------------------

export const FIELD = {
  headline: "copy.headline",
  body: "copy.body",
  toneWords: "copy.toneWords",
  imageRequest: "copy.imageRequest",
  motion: "motion",
} as const;

export type BriefField = (typeof FIELD)[keyof typeof FIELD];

export const emptyCopy = (): SectionCopy => ({
  headline: "",
  body: "",
  toneWords: [],
  imageRequest: null,
  motionRequest: null,
  rawOnly: false,
  raw: null,
});

export const emptySectionBrief = (): SectionBrief => ({
  copy: null,
  images: [],
  motion: null,
  skipped: false,
  prefilled: [],
});

export const answerFor = (answers: Record<string, SectionBrief>, key: string): SectionBrief =>
  answers[key] ?? emptySectionBrief();

/** Once the client edits a field it is theirs, so the mark that says we filled it in comes off. */
export const clearMark = (brief: SectionBrief, field: BriefField): string[] =>
  brief.prefilled.filter((f) => f !== field);

/** Puts the Design Brain's suggestions into an untouched section. Never overwrites an answer. */
export function applyPrefill(brief: SectionBrief, prefill: SectionPrefill | undefined): SectionBrief {
  if (!prefill || brief.copy || brief.motion || brief.skipped || brief.images.length) return brief;
  return {
    ...brief,
    copy: { ...prefill.copy },
    motion: prefill.motion,
    prefilled: [...prefill.fields],
  };
}

export const slotChoiceFor = (brief: SectionBrief, slot: number): SlotChoice | undefined =>
  brief.images.find((i) => i.slot === slot);

/** Replaces one slot's choice and leaves the rest alone. */
export function withSlotChoice(brief: SectionBrief, choice: SlotChoice): SectionBrief {
  const images = brief.images.filter((i) => i.slot !== choice.slot);
  images.push(choice);
  images.sort((a, b) => a.slot - b.slot);
  return { ...brief, images };
}

// ---------------------------------------------------------------------------------------------------------
// Picture slots, measured from the page itself
// ---------------------------------------------------------------------------------------------------------

/** Used only when the band has no picture to measure, and the card says so in those words. */
export const DEFAULT_SLOT_WIDTH = 1600;
export const DEFAULT_SLOT_HEIGHT = 900;

export interface SlotSpec {
  slot: number;
  ratio: number;
  ratioLabel: string;
  width: number;
  height: number;
  /** "page" when the size was measured off the picture there now, "default" when it is ours. */
  from: "page" | "default";
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

export function ratioLabel(width: number, height: number): string {
  if (width <= 0 || height <= 0) return "any shape";
  const divisor = gcd(Math.round(width), Math.round(height)) || 1;
  const w = Math.round(width) / divisor;
  const h = Math.round(height) / divisor;
  if (w <= 40 && h <= 40) return `${w} to ${h}`;
  return `${(width / height).toFixed(2)} to 1`;
}

/**
 * What one picture slot wants. Measured from the picture that is in that place today where there is
 * one, so the client is told the shape their own page actually uses.
 */
export function slotSpec(section: PageSection, slot: number): SlotSpec {
  const here = section.images[slot];
  const sized = here && here.width && here.height ? here : null;
  const fallback = sized ?? section.images.find((i) => i.width && i.height) ?? null;
  const width = fallback?.width ?? DEFAULT_SLOT_WIDTH;
  const height = fallback?.height ?? DEFAULT_SLOT_HEIGHT;
  return {
    slot,
    ratio: width / height,
    ratioLabel: ratioLabel(width, height),
    width,
    height,
    from: fallback ? "page" : "default",
  };
}

export const slotsOf = (section: PageSection): number[] =>
  Array.from({ length: Math.max(0, section.imageSlots) }, (_, i) => i);

// ---------------------------------------------------------------------------------------------------------
// Speed, which is the guardrail the client is most likely to trip
// ---------------------------------------------------------------------------------------------------------

/** About 1.4 Mbps, the mobile connection the speed check measures on. */
export const MOBILE_BYTES_PER_SECOND = 175_000;

/** The speed guardrail: the biggest picture on the page should be on screen inside this. */
export const SPEED_BUDGET_MS = 2500;

export const msForBytes = (bytes: number): number =>
  Math.round((Math.max(0, bytes) / MOBILE_BYTES_PER_SECOND) * 1000);

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "nothing yet";
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const bytesOfChoice = (section: PageSection, choice: SlotChoice, assets: Map<string, AssetView>): number => {
  if (choice.source === "keep") return section.images[choice.slot]?.bytes ?? 0;
  if (!choice.assetId) return 0;
  return assets.get(choice.assetId)?.bytes ?? 0;
};

/** What this band's pictures weigh once the client's choices are applied. */
export function sectionBytes(
  section: PageSection,
  brief: SectionBrief,
  assets: Map<string, AssetView>,
): number {
  if (brief.skipped) return section.images.reduce((sum, i) => sum + (i.bytes ?? 0), 0);
  const chosen = brief.images.reduce((sum, c) => sum + bytesOfChoice(section, c, assets), 0);
  const untouched = section.images
    .filter((_, index) => !brief.images.some((c) => c.slot === index))
    .reduce((sum, i) => sum + (i.bytes ?? 0), 0);
  return chosen + untouched;
}

export function pageBytes(
  sections: PageSection[],
  answers: Record<string, SectionBrief>,
  assets: Map<string, AssetView>,
): number {
  return sections.reduce((sum, s) => sum + sectionBytes(s, answerFor(answers, s.key), assets), 0);
}

// ---------------------------------------------------------------------------------------------------------
// Movement
// ---------------------------------------------------------------------------------------------------------

export const motionMeta = (id: MotionChoice | null): MotionMeta | null =>
  id ? (MOTION_OPTIONS.find((m) => m.id === id) ?? null) : null;

const wordsOf = (text: string): Set<string> =>
  new Set(
    text
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 3),
  );

/**
 * Turns the Design Brain's sentence about movement into one of the tiles, by how many words the two
 * share. No sentence is matched by name, so a new direction or a new tile needs no code change. When
 * nothing matches we leave it empty rather than guess.
 */
export function motionFromAnimation(animation: string, motionDial: number): MotionChoice | null {
  const said = wordsOf(animation);
  if (!said.size) return null;
  let best: { id: MotionChoice; score: number; cost: number } | null = null;
  for (const option of MOTION_OPTIONS) {
    const mine = wordsOf(`${option.name} ${option.note}`);
    let score = 0;
    for (const word of mine) if (said.has(word)) score += 1;
    // A direction that asks for very little movement is not offered an expensive tile on our say so.
    if (motionDial <= 2 && option.speedCostMs > 20) score -= 1;
    if (score <= 0) continue;
    if (!best || score > best.score || (score === best.score && option.speedCostMs < best.cost))
      best = { id: option.id, score, cost: option.speedCostMs };
  }
  return best?.id ?? null;
}

// ---------------------------------------------------------------------------------------------------------
// Warnings. Every one of these tells the client what Guard will measure. None of them blocks.
// ---------------------------------------------------------------------------------------------------------

export interface BriefWarning {
  id: string;
  text: string;
}

/** A picture this wide across usually ends up behind the words rather than beside them. */
const WIDE_ENOUGH_TO_SIT_BEHIND_TEXT = 1.9;

/** The point at which one band's pictures are worth mentioning on their own. */
const HEAVY_SECTION_MS = 300;

export function sectionWarnings(args: {
  section: PageSection;
  brief: SectionBrief;
  assets: Map<string, AssetView>;
  bytesHere: number;
  bytesOnPage: number;
}): BriefWarning[] {
  const { section, brief, assets, bytesHere, bytesOnPage } = args;
  const out: BriefWarning[] = [];
  if (brief.skipped) return out;

  const hereMs = msForBytes(bytesHere);
  const pageMs = msForBytes(bytesOnPage);
  if (hereMs >= HEAVY_SECTION_MS || pageMs > SPEED_BUDGET_MS) {
    const overBudget = pageMs > SPEED_BUDGET_MS;
    out.push({
      id: "weight",
      text: overBudget
        ? `The pictures on this page come to ${formatBytes(bytesOnPage)}, about ${pageMs} ms of loading on the connection the speed check uses. The budget is ${SPEED_BUDGET_MS} ms, and this band is ${formatBytes(bytesHere)} of it. We will compress them, and we will tell you if we cannot get under it.`
        : `This band's pictures are ${formatBytes(bytesHere)}, about ${hereMs} ms of loading. The whole page is at about ${pageMs} ms against a budget of ${SPEED_BUDGET_MS} ms.`,
    });
  }

  if (section.text.trim()) {
    for (const choice of brief.images) {
      if (choice.source === "keep") continue;
      const asset = choice.assetId ? assets.get(choice.assetId) : null;
      const spec = slotSpec(section, choice.slot);
      const ratio = asset?.width && asset.height ? asset.width / asset.height : spec.ratio;
      if (ratio >= WIDE_ENOUGH_TO_SIT_BEHIND_TEXT) {
        out.push({
          id: `contrast-${choice.slot}`,
          text: "A picture this wide usually sits behind the words. If it is busy where the text falls, the contrast check will fail and we will darken it or move the text. Pick one with a calm area if you can.",
        });
        break;
      }
    }
  }

  const meta = motionMeta(brief.motion);
  if (meta?.needsScrollDriven) {
    out.push({
      id: "motion-safari",
      text: `${meta.name} needs scroll driven movement, which older Safari ignores. On those phones: ${meta.safariFallback}`,
    });
  }
  if (meta && meta.speedCostMs >= 35) {
    out.push({
      id: "motion-speed",
      text: `${meta.name} adds roughly ${meta.speedCostMs} ms to how long the page takes to settle.`,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------------------------------------

export const sectionIsAnswered = (brief: SectionBrief): boolean =>
  brief.skipped ||
  Boolean(brief.copy && (brief.copy.headline.trim() || brief.copy.body.trim() || brief.copy.raw)) ||
  brief.images.length > 0 ||
  brief.motion !== null;

export const answeredCount = (sections: PageSection[], answers: Record<string, SectionBrief>): number =>
  sections.filter((s) => sectionIsAnswered(answerFor(answers, s.key))).length;

/** Where to reopen the flow after a closed browser: the saved section, or the first unanswered one. */
export function resumeIndex(sections: PageSection[], brief: PageBrief): number {
  const saved = brief.currentSection ? sections.findIndex((s) => s.key === brief.currentSection) : -1;
  if (saved >= 0) return saved;
  const next = sections.findIndex((s) => !sectionIsAnswered(answerFor(brief.answers, s.key)));
  return next >= 0 ? next : Math.max(0, sections.length - 1);
}

// ---------------------------------------------------------------------------------------------------------
// Which bands are worth briefing, and in what order
// ---------------------------------------------------------------------------------------------------------

/**
 * The numbers behind the structural rule. Every one of them is measured off the crawled band, so a
 * menu on a florist's site and a menu on a law firm's site are read the same way, and neither is
 * recognised by its name.
 */
export const STRUCTURAL = {
  /** A picture this big along its longest side is part of the story, not a logo or an icon. */
  CONTENT_PICTURE_PX: 400,
  /** Fewer words than this and the band is not telling a visitor anything. */
  QUIET_WORDS: 24,
  /** More words than this and it reads as prose, whatever its capital letters suggest. */
  LABEL_RUN_WORDS: 60,
  /** Half the words starting with a capital reads as a row of labels rather than a sentence. */
  LABEL_CAPITAL_SHARE: 0.5,
} as const;

/** What one band looks like once it is measured rather than read. */
export interface BandShape {
  words: number;
  /** How many of the words start with a capital letter, between 0 and 1. */
  capitalShare: number;
  fullStops: number;
  /** The longest side of the biggest picture in the band today, in pixels. */
  biggestPicturePx: number;
}

export function bandShape(section: PageSection): BandShape {
  const words = section.text.trim().split(/\s+/).filter(Boolean);
  const lettered = words.filter((w) => /[A-Za-z]/.test(w));
  const capitals = lettered.filter((w) => /^[A-Z]/.test(w.replace(/^[^A-Za-z]+/, "")));
  const biggest = section.images.reduce(
    (most, image) => Math.max(most, image.width ?? 0, image.height ?? 0),
    0,
  );
  return {
    words: words.length,
    capitalShare: lettered.length ? capitals.length / lettered.length : 0,
    fullStops: (section.text.match(/[.!?]/g) ?? []).length,
    biggestPicturePx: biggest,
  };
}

/**
 * True when this band is the furniture around the page rather than a piece of the page itself.
 *
 * Nothing here looks at what a band is called. The rule is:
 *
 * 1. A band that expects two or more pictures, or that already carries a picture big enough to be
 *    part of the story, is never furniture.
 * 2. A band with nowhere to put a picture, fewer than a couple of dozen words and at most one full
 *    stop is furniture: it has nothing to say and no room to show anything.
 * 3. A band sitting first or last on the page whose words read as a row of labels, which is to say
 *    at least half of them start with a capital, with few full stops and not many words, is
 *    furniture as well.
 *
 * Words written in a script with no capital letters only ever meet rule two, which is the safe way
 * round: the band is offered for briefing rather than quietly left alone.
 */
export function isStructuralBand(section: PageSection, sections: PageSection[]): boolean {
  if (section.imageSlots >= 2) return false;
  const shape = bandShape(section);
  if (shape.biggestPicturePx >= STRUCTURAL.CONTENT_PICTURE_PX) return false;

  if (section.imageSlots === 0 && shape.words <= STRUCTURAL.QUIET_WORDS && shape.fullStops <= 1)
    return true;

  const orders = sections.map((s) => s.order);
  const atAnEdge = section.order === Math.min(...orders) || section.order === Math.max(...orders);
  const readsAsLabels =
    shape.words >= 3 &&
    shape.words <= STRUCTURAL.LABEL_RUN_WORDS &&
    shape.capitalShare >= STRUCTURAL.LABEL_CAPITAL_SHARE &&
    shape.fullStops <= 2;
  return atAnEdge && readsAsLabels;
}

/** What we mark a band before the client has said anything about it. */
export const defaultMark = (section: PageSection, sections: PageSection[]): BandMark =>
  isStructuralBand(section, sections) ? "leave" : "brief";

/** The client's mark where they made one, ours where they have not. */
export const markOf = (
  answers: Record<string, SectionBrief>,
  section: PageSection,
  sections: PageSection[],
): BandMark => answers[section.key]?.mark ?? defaultMark(section, sections);

/** A band the client asked for, shaped like a crawled one so the rest of the flow treats it alike. */
export function addedSection(band: AddedBand, order: number): PageSection {
  return {
    key: band.key,
    name: band.name,
    namedFrom: "label",
    selector: "",
    order,
    text: "",
    headings: [],
    images: [],
    hasMotion: false,
    /** One slot, so a band that is not built yet can still be given a picture. */
    imageSlots: 1,
  };
}

/** One row of the list the client sees before any question is asked. */
export interface BandRow {
  key: string;
  section: PageSection;
  /** True when the client asked for this band and the crawler never saw it. */
  added: boolean;
  mark: BandMark;
}

/**
 * The bands in the order they will be worked through: the client's order where they set one, the
 * order the crawler found otherwise. A key the client took out of the order is left out here too.
 */
export function bandRows(
  sections: PageSection[],
  plan: { bandOrder: string[]; addedBands: AddedBand[] },
  answers: Record<string, SectionBrief>,
): BandRow[] {
  const crawled = new Map(sections.map((s) => [s.key, s]));
  const added = new Map(plan.addedBands.map((b) => [b.key, b]));
  const keys = plan.bandOrder.length
    ? plan.bandOrder.filter((key) => crawled.has(key) || added.has(key))
    : [...sections.map((s) => s.key), ...plan.addedBands.map((b) => b.key)];

  return keys.map((key, index) => {
    const found = crawled.get(key);
    if (found) return { key, section: found, added: false, mark: markOf(answers, found, sections) };
    const band = added.get(key)!;
    const section = addedSection(band, index + 1);
    return { key, section, added: true, mark: answers[key]?.mark ?? "brief" };
  });
}

/** The bands that are actually being briefed, which is what the walk covers. */
export const walkOf = (rows: BandRow[]): PageSection[] =>
  rows.filter((row) => row.mark === "brief").map((row) => row.section);

/** The order as it stands, ready to be saved after a move, a removal or an addition. */
export const keysOf = (rows: BandRow[]): string[] => rows.map((row) => row.key);

/** Moves one band up or down the list. Out of range moves leave the order exactly as it was. */
export function moveKey(keys: string[], key: string, by: number): string[] {
  const at = keys.indexOf(key);
  const to = at + by;
  if (at < 0 || to < 0 || to >= keys.length) return keys;
  const next = [...keys];
  next.splice(at, 1);
  next.splice(to, 0, key);
  return next;
}

/** A key for a band the client just asked for, never one the crawler or an earlier band already uses. */
export function nextAddedKey(taken: string[]): string {
  const used = new Set(taken);
  for (let n = 1; n <= used.size + 1; n += 1) {
    const key = `added-${n}`;
    if (!used.has(key)) return key;
  }
  return `added-${used.size + 1}`;
}
