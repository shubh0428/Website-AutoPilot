// Composer and Animator: build three real options for one page, from the blueprint for the client's
// industry and their approved brand kit.
//
// Every option is rendered as a real page and screenshotted, because a client cannot judge a
// description. Nothing is shown until the Critic and the Guard have both passed it.

import { getDesignContext, type DesignContextResult } from "@autopilot/design-brain";
import type { BandPlan } from "@autopilot/core";
import type { PageTypeId } from "@autopilot/design-brain";
import type { JobContext } from "../../runtime/context";
import { sharedChromiumForDesign } from "./browser";
import { scoreOption, type CriticVerdict } from "./critic";
import { accessibilityProblems, readableText } from "./guard";
import { repairContrast } from "./repair";

/** What makes each option different, in the client's own terms. */
export const OPTION_REASON: Record<OptionLabel, string> = {
  calm: "The quietest of the three. Nothing moves, the photography carries it, and it loads fastest.",
  lively: "A middle version. Sections ease into view as you scroll, without getting in the way of reading.",
  bold: "The most confident. Larger type, stronger reveals, and more of the screen given to the work.",
};

/** The three options every page is offered as. The same page, at three levels of confidence. */
export const OPTION_LABELS = ["calm", "lively", "bold"] as const;
export type OptionLabel = (typeof OPTION_LABELS)[number];

/** How much movement each option gets, as a nudge to the direction's own motion dial. */
const MOTION_BY_OPTION: Record<OptionLabel, number> = { calm: -3, lively: 0, bold: 3 };

export interface ComposedOption {
  label: OptionLabel;
  html: string;
  css: string;
  patternsUsed: string[];
  directionId: string;
  blueprintId: string | null;
  /** The one line a client reads under the option, explaining what makes this one different. */
  reason: string;
  verdict: CriticVerdict;
  screenshotDesktop: Buffer | null;
  screenshotMobile: Buffer | null;
  /** What this one option cost to draft, so the daily cap can be set from real numbers. */
  costUsd: number;
  sectionCount: number;
}

export interface ComposeInput {
  pageType: PageTypeId;
  /** The client's own running order of bands, when they briefed this page. */
  bands?: BandPlan[] | null;
  pageUrl?: string;
  industryId?: string;
  /** The style the client chose, which overrides the industry's own first choice. */
  directionId?: string;
}

/**
 * Picks the patterns for one option. The blueprint already ranks the options for each slot, so this
 * chooses by how much movement the option wants rather than reordering the design.
 */
export const choosePatterns = (
  context: DesignContextResult,
  option: OptionLabel,
  /** When the client set a running order, the patterns follow their bands, not the blueprint. */
  bands?: BandPlan[] | null,
): { sectionType: string; patternId: string }[] => {
  const blueprint = context.blueprint;
  if (!blueprint) return [];
  const wanted = bands?.length
    ? new Set(bands.map((b) => b.sectionType).filter((t): t is string => Boolean(t)))
    : null;
  const target = Math.max(
    0,
    Math.min(10, (context.directions[0]?.direction.dials.motion ?? 5) + MOTION_BY_OPTION[option]),
  );
  const byId = new Map(context.patterns.map((p) => [p.id, p]));

  return blueprint.sections.flatMap((section) => {
    if (wanted && !wanted.has(section.sectionType)) return [];
    const usable = section.patternOptions.map((id) => byId.get(id)).filter((p) => p !== undefined);
    if (usable.length === 0) return [];
    // Closest to the movement this option wants, then the lightest, so a tie never costs speed.
    const best = usable.sort(
      (a, b) =>
        Math.abs(a.motionLevel * 5 - target) - Math.abs(b.motionLevel * 5 - target) ||
        a.weightKb - b.weightKb,
    )[0];
    return best ? [{ sectionType: section.sectionType, patternId: best.id }] : [];
  });
};

/** Renders one option and takes the two screenshots a client actually looks at. */
export const renderOption = async (
  html: string,
): Promise<{ desktop: Buffer; mobile: Buffer }> => {
  const browser = await sharedChromiumForDesign();

  // One at a time, closing each context before opening the next: the worker shares one Chromium and
  // open contexts are what hold memory.
  const shoot = async (width: number, height: number, mobile: boolean): Promise<Buffer> => {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: mobile ? 2 : 1,
      isMobile: mobile,
      hasTouch: mobile,
    });
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: "load" });
      await page.waitForTimeout(600);
      return await page.screenshot({ fullPage: true, animations: "disabled" });
    } finally {
      await context.close();
    }
  };

  const desktop = await shoot(1440, 900, false);
  const mobile = await shoot(390, 844, true);
  return { desktop, mobile };
};

export interface ComposeResult {
  pageType: PageTypeId;
  options: ComposedOption[];
  /** What was refused, with the page itself, so a rejection can be opened rather than guessed at. */
  rejected: { label: OptionLabel; reasons: string[]; html: string | null; directionId: string }[];
}

/**
 * Builds the three options, scores them, and keeps only those the Critic passes. A rejected option is
 * returned with its reasons so Composer can be asked again with that feedback, rather than silently
 * showing the client fewer choices with no explanation.
 */
export const composeOptions = async (
  ctx: JobContext,
  input: ComposeInput,
  buildHtml: (
    context: DesignContextResult,
    option: OptionLabel,
    patterns: { sectionType: string; patternId: string }[],
    bands: BandPlan[] | null,
  ) => Promise<{ html: string; css: string }>,
): Promise<ComposeResult> => {
  const { db, site } = ctx;
  if (!site) throw new Error("Composer needs a site");

  const context = await getDesignContext(db, site.id, input.pageType, {
    industryId: input.industryId,
    directionId: input.directionId,
  });

  if (context.brandKit && !context.brandKit.approved)
    throw new Error("the brand kit has not been approved yet, so nothing may be designed against it");

  const direction = context.directions[0]?.direction;
  if (!direction) throw new Error(`no design direction is available for ${input.pageType}`);

  const options: ComposedOption[] = [];
  const rejected: {
    label: OptionLabel;
    reasons: string[];
    html: string | null;
    directionId: string;
  }[] = [];

  for (const label of OPTION_LABELS) {
    const spentBefore = ctx.meter.spent;
    const patterns = choosePatterns(context, label, input.bands ?? null);
    const built = await buildHtml(context, label, patterns, input.bands ?? null);
    let html = built.html;
    const css = built.css;
    const costUsd = Number((ctx.meter.spent - spentBefore).toFixed(4));

    const verdict = scoreOption(html, css, direction, context.brandKit);
    if (!verdict.passed) {
      rejected.push({ label, reasons: verdict.reasons, html, directionId: direction.id });
      continue;
    }

    const browser = await sharedChromiumForDesign();

    // Unreadable text is repaired once before it is judged. Three rewrites of the instruction did not
    // stop the model inventing a colour behind text, so the page is corrected rather than asked again.
    const repair = await repairContrast(
      browser,
      html,
      Object.values(context.brandKit?.colourTokens ?? {}),
    );
    html = repair.html;

    const access = await accessibilityProblems(browser, html);
    if (access.serious + access.critical > 0) {
      rejected.push({
        label,
        reasons: [`Accessibility problems that would lock people out: ${access.summaries.join(" | ")}`],
        html,
        directionId: direction.id,
      });
      continue;
    }

    const readable = await readableText(browser, html);
    if (readable.textInCanvasOrImageOnly.length > 0) {
      rejected.push({ label, reasons: readable.textInCanvasOrImageOnly, html, directionId: direction.id });
      continue;
    }

    const shots = await renderOption(html);
    options.push({
      label,
      html,
      css,
      patternsUsed: patterns.map((p) => p.patternId),
      directionId: direction.id,
      blueprintId: context.blueprint?.id ?? null,
      reason: `${direction.name}. ${OPTION_REASON[label]}`,
      verdict,
      screenshotDesktop: shots.desktop,
      screenshotMobile: shots.mobile,
      costUsd,
      sectionCount: patterns.length,
    });
  }

  return { pageType: input.pageType, options, rejected };
};
