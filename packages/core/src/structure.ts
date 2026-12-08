// What a site is actually made of, and what a client asked us to do to it.
//
// Nothing in here names an industry, a page or a section. Every value is read off the site that was
// crawled, so the same code produces different tabs, different sections and different questions for
// a florist and for a law firm.

/** A picture as it exists on the page today. */
export interface SectionImage {
  src: string;
  alt: string;
  width: number | null;
  height: number | null;
  /** Weight on the wire, where it could be measured. Used to warn about speed before a build. */
  bytes: number | null;
}

/**
 * One band of a page, named the way a person would name it.
 *
 * The name comes from the section's own heading, its landmark role or label, or the shape of what is
 * inside it. A class name is never shown to anybody.
 */
export interface PageSection {
  /** Stable within a page, so a half finished brief still lines up after a re-crawl. */
  key: string;
  /** For example "opening banner", "list of services", "row of client logos". */
  name: string;
  /** Where the name came from, so the UI can be honest when it had to fall back to a position. */
  namedFrom: "heading" | "label" | "shape" | "position";
  selector: string;
  order: number;
  /** The words in it now, so the client can see what they are replacing. */
  text: string;
  headings: string[];
  images: SectionImage[];
  /** True when anything in it already moves, so motion is not offered as though it were new. */
  hasMotion: boolean;
  /** How many pictures this band's layout expects, which drives the number of image slots. */
  imageSlots: number;
}

/** One page of the site, as the crawler found it. */
export interface PageStructure {
  url: string;
  path: string;
  title: string | null;
  /** Best guess from the Design Brain's page types. Shown and used for ranking, never branched on. */
  pageType: string | null;
  /** Position in the site's own navigation, so tabs read in a familiar order. */
  navOrder: number;
  sections: PageSection[];
  crawledAt: string;
}

/** Where a page has got to, which is what the tab's pill shows. */
export type PageDesignStage =
  | "not_started"
  | "brief_in_progress"
  | "options_ready"
  | "picked_building"
  /** Built and published somewhere a client can visit, but not in place of the page itself. */
  | "preview_published"
  | "live";

/** What the client said a section should say, built from their own words. */
export interface SectionCopy {
  headline: string;
  body: string;
  /** The words they used about how it should feel, in their own language. */
  toneWords: string[];
  /** Anything they mentioned in passing about pictures or movement, kept rather than discarded. */
  imageRequest: string | null;
  motionRequest: string | null;
  /** True when we could not structure what they said and are showing it to them raw. */
  rawOnly: boolean;
  raw: string | null;
}

/** Where a picture in a slot comes from. */
export type AssetSource = "uploaded" | "existing" | "generated" | "keep";

export interface SlotChoice {
  slot: number;
  source: AssetSource;
  /** The asset chosen, when one was chosen. Absent means keep what is there. */
  assetId: string | null;
}

/** The movement options, as tiles a person recognises on sight rather than words they must invent. */
export type MotionChoice =
  | "none"
  | "fade_up"
  | "staggered_reveal"
  | "parallax_background"
  | "pin_and_scrub"
  | "mask_wipe"
  | "count_up"
  | "marquee";

/**
 * Whether a band is being redesigned or left exactly as it is.
 *
 * Marked for every band before the client answers anything, so they see the whole job in one list
 * rather than discovering a thirteenth card. Structural bands default to being left alone.
 */
export type BandMark = "brief" | "leave";

/**
 * A band the client added themselves, which the crawler never saw because it is not on the site yet.
 */
export interface AddedBand {
  key: string;
  name: string;
  /** Which of the Design Brain's section types it should be treated as, when the client said. */
  sectionType: string | null;
}

/** One section's answers. Every field may be empty: a brief is useful before it is finished. */
export interface SectionBrief {
  copy: SectionCopy | null;
  images: SlotChoice[];
  motion: MotionChoice | null;
  /** True when the client chose to leave this band exactly as it is. */
  skipped: boolean;
  /** Which fields we filled in for them, so the UI can mark ours apart from theirs. */
  prefilled: string[];
  /** Whether this band is being redesigned at all. */
  mark?: BandMark;
}

export interface PageBrief {
  path: string;
  directionId: string | null;
  rejectedDirections: string[];
  answers: Record<string, SectionBrief>;
  currentSection: string | null;
  status: "in_progress" | "ready" | "building" | "built" | "abandoned";
  /**
   * The bands in the order the client wants them, by key. The crawl decides which bands exist; this
   * decides the order they run in and may leave one out. Empty means the order the crawler found.
   */
  bandOrder: string[];
  /** Bands the client asked for that are not on the site today. */
  addedBands: AddedBand[];
}

/**
 * How one band is going to be built: which band it is, how the Design Brain says to treat it, and
 * what the client asked for. The three decisions are kept apart on purpose, because they come from
 * three different places and one must never quietly overrule another.
 */
export interface BandPlan {
  key: string;
  /** What the client calls it, from the crawl or from them. */
  name: string;
  order: number;
  /** The Design Brain section type this band was classified as, or null when nothing fitted. */
  sectionType: string | null;
  /** Why it was classified that way, so a wrong guess can be seen rather than puzzled over. */
  classifiedBy: "heading" | "shape" | "model" | "client" | "none";
  /** What is in the band today, absent for a band the client added. */
  current: PageSection | null;
  /** What the client asked for, absent when they left the band alone. */
  brief: SectionBrief | null;
  /** True when the band is being kept exactly as it is. */
  keepAsIs: boolean;
}

/** What the motion tiles tell a person about the cost of their choice. */
export interface MotionMeta {
  id: MotionChoice;
  name: string;
  /** One line, in plain words, about what it costs. */
  note: string;
  /** True when it relies on scroll driven CSS, which older Safari ignores. */
  needsScrollDriven: boolean;
  /** What somebody on older Safari sees instead. */
  safariFallback: string;
  /** Rough effect on the speed guardrail, in milliseconds. */
  speedCostMs: number;
}

export const MOTION_OPTIONS: readonly MotionMeta[] = [
  {
    id: "none",
    name: "No movement",
    note: "Nothing moves. The fastest option and the safest on every browser.",
    needsScrollDriven: false,
    safariFallback: "The same thing everywhere.",
    speedCostMs: 0,
  },
  {
    id: "fade_up",
    name: "Fade up",
    note: "The band rises gently into place as it comes into view.",
    needsScrollDriven: false,
    safariFallback: "The same thing everywhere.",
    speedCostMs: 10,
  },
  {
    id: "staggered_reveal",
    name: "One after another",
    note: "Each item appears just after the one before it.",
    needsScrollDriven: false,
    safariFallback: "The same thing everywhere.",
    speedCostMs: 15,
  },
  {
    id: "parallax_background",
    name: "Drifting background",
    note: "The picture behind drifts slower than the words in front as you scroll.",
    needsScrollDriven: true,
    safariFallback: "The picture stays still, which still looks deliberate.",
    speedCostMs: 40,
  },
  {
    id: "pin_and_scrub",
    name: "Hold and play",
    note: "The band holds still while its content advances as you scroll.",
    needsScrollDriven: true,
    safariFallback: "The content appears in one piece, in order.",
    speedCostMs: 60,
  },
  {
    id: "mask_wipe",
    name: "Wipe reveal",
    note: "The picture is uncovered as you reach it.",
    needsScrollDriven: true,
    safariFallback: "The picture is simply there.",
    speedCostMs: 35,
  },
  {
    id: "count_up",
    name: "Counting numbers",
    note: "Numbers count up to their value once, when you first see them.",
    needsScrollDriven: false,
    safariFallback: "The same thing everywhere.",
    speedCostMs: 10,
  },
  {
    id: "marquee",
    name: "Moving row",
    note: "A row moves steadily sideways. Needs a keyboard reachable control.",
    needsScrollDriven: false,
    safariFallback: "The same thing everywhere.",
    speedCostMs: 25,
  },
];
