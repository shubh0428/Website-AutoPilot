// The shape of the Design Brain. Every seed file and every table column follows these types, so a
// change here is a change everywhere and the compiler finds the places that need updating.

/** How much a design moves, how varied it is, how tightly packed. Each 0 to 10, as Taste Skill uses. */
export interface Dials {
  variance: number;
  motion: number;
  density: number;
}

export type Licence = "MIT" | "Apache-2.0" | "BSD-3-Clause" | "ISC" | "GSAP-standard";

/** Sources we may ship code from. Anything else is inspiration only and must be rebuilt as our own. */
export const ALLOWED_LICENCES: readonly Licence[] = [
  "MIT",
  "Apache-2.0",
  "BSD-3-Clause",
  "ISC",
  // Allowed in a client's own site code. Restricts tools that compete with Webflow's animation
  // builder, so it needs a legal look before we ever build a visual animation editor.
  "GSAP-standard",
];

export const isAllowedLicence = (value: string): value is Licence =>
  (ALLOWED_LICENCES as readonly string[]).includes(value);

export interface Industry {
  id: string;
  name: string;
  subIndustries: string[];
  /** Who is actually buying, in their own words. */
  audience: string;
  /** The moment that makes someone start looking. */
  buyingTrigger: string;
  /** What this kind of buyer needs to see before they believe you. */
  trustSignals: string[];
  /** The three directions that suit this industry, best first. */
  bestDirections: string[];
}

export type PageTypeId =
  | "home"
  | "about"
  | "services_list"
  | "service_detail"
  | "products_list"
  | "product_detail"
  | "portfolio_list"
  | "project_detail"
  | "team"
  | "contact"
  | "blog_list"
  | "blog_post"
  | "pricing"
  | "careers"
  | "faq"
  | "campaign_landing";

export interface PageType {
  id: PageTypeId;
  name: string;
  purpose: string;
}

export interface SectionType {
  id: string;
  name: string;
  purpose: string;
  /** True when this band normally carries text search engines and AI must be able to read. */
  carriesKeyText: boolean;
}

export interface DesignDirection {
  id: string;
  name: string;
  summary: string;
  typePairing: string;
  colourApproach: string;
  spacingDensity: string;
  imageTreatment: string;
  dials: Dials;
  allowedPatternFamilies: string[];
  /** Things that make a page look machine made. Never produced, whatever a skill says. */
  bannedTells: string[];
}

export type PatternStatus = "candidate" | "testing" | "approved" | "parked";
export type InstallMethod = "shadcn_registry" | "npm" | "vendored_file" | "our_own";

export interface TestLabResult {
  lcpMs: number | null;
  cls: number | null;
  axeSerious: number | null;
  reducedMotionOk: boolean | null;
  viewportsOk: boolean | null;
  testedAt: string | null;
}

export interface Pattern {
  id: string;
  name: string;
  sectionType: string;
  /** What it does, in words a client would understand. */
  description: string;
  source: string;
  licence: Licence | "inspiration-only";
  pinnedVersion: string | null;
  installMethod: InstallMethod;
  dependencies: string[];
  weightKb: number;
  /** 0 calm, 1 lively, 2 bold. */
  motionLevel: 0 | 1 | 2;
  moodTags: string[];
  /** Industry id to a score of 0 to 5. Missing means unscored, not zero. */
  industryFit: Record<string, number>;
  reducedMotionFallback: string;
  mobileBehaviour: string;
  previewImage: string | null;
  testLab: TestLabResult;
  status: PatternStatus;
  /** Why it is parked, or why it was approved. Always filled when status is parked. */
  statusReason: string | null;
  /** Where a reference site inspired it. Described in words, never copied. */
  inspiration: string | null;
}

export interface BlueprintSection {
  order: number;
  sectionType: string;
  /** Pattern ids that suit this slot, best first. */
  patternOptions: string[];
  animation: string;
  copyGoal: string;
  requiredContent: string;
  seoNotes: string;
}

export type BlueprintStatus = "draft" | "approved";

export interface PageBlueprint {
  id: string;
  industryId: string;
  pageType: PageTypeId;
  directionId: string;
  sections: BlueprintSection[];
  status: BlueprintStatus;
}

export interface BrandKit {
  siteId: string;
  logoPaths: string[];
  colourTokens: Record<string, string>;
  fonts: { heading: string; body: string };
  toneOfVoice: string;
  imageryRules: string[];
  motionLevel: 0 | 1 | 2;
  dos: string[];
  donts: string[];
  approved: boolean;
}

/** One excerpt of a vendored skill, ready to drop into a prompt. */
export interface SkillExcerpt {
  skill: string;
  licence: Licence;
  heading: string;
  text: string;
}

/** Everything a Composer prompt needs, in one object. */
export interface DesignContext {
  industry: Industry;
  brandKit: BrandKit | null;
  directions: { direction: DesignDirection; reason: string }[];
  blueprint: PageBlueprint | null;
  patterns: Pattern[];
  bannedTells: string[];
  skillExcerpts: SkillExcerpt[];
}
