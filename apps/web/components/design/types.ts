// The design rows the dashboard reads, and the small bits of wording shared between the Design tab
// and the Showcase. Columns match supabase/migrations/20261207000003_design_brain.sql.

export type OptionLabel = "calm" | "lively" | "bold";

export const OPTION_ORDER: OptionLabel[] = ["calm", "lively", "bold"];

export const OPTION_TITLE: Record<OptionLabel, string> = {
  calm: "Calm",
  lively: "Lively",
  bold: "Bold",
};

export const isOptionLabel = (v: string): v is OptionLabel => (OPTION_ORDER as readonly string[]).includes(v);

export interface BrandKitRow {
  id: string;
  logo_paths: string[];
  colour_tokens: Record<string, string> | null;
  fonts: { heading?: string | null; body?: string | null } | null;
  tone_of_voice: string;
  imagery_rules: string[];
  motion_level: number;
  dos: string[];
  donts: string[];
  approved: boolean;
  approved_at: string | null;
  updated_at: string;
}

export interface RecommendationRow {
  id: string;
  created_at: string;
  run_id: string | null;
  page_type: string;
  page_url: string | null;
  direction_id: string;
  blueprint_id: string | null;
  option_label: string;
  /** One plain sentence from Composer saying what makes this option different from the other two. */
  reason: string | null;
  preview_path: string | null;
  screenshot_desktop: string | null;
  screenshot_mobile: string | null;
  patterns_used: string[];
  critic_scores: Record<string, unknown> | null;
  ai_tells_found: string[];
  guardrails: Record<string, unknown> | null;
  status: string;
}

export interface FeedbackRow {
  id: string;
  created_at: string;
  recommendation_id: string;
  verdict: string;
  reasons: string[];
  note: string | null;
}

/** One band of the page, in the order the blueprint puts it. */
export interface SectionView {
  sectionType: string;
  name: string;
  copyGoal: string;
}

export interface OptionView {
  id: string;
  label: OptionLabel;
  /** One line saying why this version was built this way. */
  reason: string;
  desktopUrl: string | null;
  mobileUrl: string | null;
  /** Whether a rendered page was stored, so the link can be offered. */
  hasPreview: boolean;
  status: string;
  designScore: number | null;
  aiTells: number;
}

export interface PageDesignView {
  pageType: string;
  pageName: string;
  pagePurpose: string;
  pageUrl: string | null;
  sections: SectionView[];
  options: OptionView[];
  /** True once a "Not quite" has been sent for this page and no newer set has arrived. */
  askedAgain: boolean;
  /** Section type to the option label the client wants for that section. */
  mix: Record<string, OptionLabel>;
}

/** What a client can say is off. The tag is what the design team learns from. */
export const NOT_QUITE_REASONS = [
  { id: "too_busy", label: "Too busy" },
  { id: "colours", label: "Colours" },
  { id: "fonts", label: "Fonts" },
  { id: "motion", label: "Movement" },
  { id: "layout", label: "Layout" },
  { id: "copy", label: "Wording" },
] as const;

export const NOT_QUITE_IDS: readonly string[] = NOT_QUITE_REASONS.map((r) => r.id);

/** How much a design moves, in the client's words. */
export const MOTION_TEXT: Record<number, string> = {
  0: "Still. Nothing moves on its own.",
  1: "Gentle. Things fade and slide a little as you scroll.",
  2: "Lively. Movement is part of the look.",
};

/**
 * A mix is recorded in design_feedback.reasons, one tag per section, as
 * "section:<section type>=<option label>". The design team reads the same tags back.
 */
export const mixTag = (sectionType: string, label: OptionLabel) => `section:${sectionType}=${label}`;

export function parseMix(reasons: string[]): Record<string, OptionLabel> {
  const out: Record<string, OptionLabel> = {};
  for (const tag of reasons) {
    const m = /^section:(.+)=(.+)$/.exec(tag);
    if (m && isOptionLabel(m[2]!)) out[m[1]!] = m[2];
  }
  return out;
}

/** Turns a stored page type id such as "service_detail" into something readable. */
export const readablePageType = (id: string) => id.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
