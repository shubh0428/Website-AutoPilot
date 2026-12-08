// The shapes and the arithmetic behind the briefing flow.
//
// Pure on purpose: no React, no database, no network. The server actions and the cards both read
// these rules, so what the warning says on the card is what the saved brief actually means.
//
// Nothing here names an industry, a page or a section. Every value comes from the crawled structure
// or from the Design Brain row that was read for this site.

import {
  MOTION_OPTIONS,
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
