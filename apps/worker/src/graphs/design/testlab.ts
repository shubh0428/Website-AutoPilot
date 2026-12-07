// The test lab: proves a candidate pattern is fit to offer a client before it is ever offered.
//
// A pattern is built onto an isolated test page and measured. Nothing here touches a client site, and
// nothing here uses a model. A pattern that passes becomes approved. One that fails is parked with the
// reason written down, so nobody has to rediscover it later.

import { AxeBuilder } from "@axe-core/playwright";
import type { Browser, Page } from "playwright";
import type { Pattern } from "@autopilot/design-brain";

/** A mid range mobile, which is the device most of our clients' visitors actually hold. */
export const MOBILE_PROFILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
} as const;

/** The three widths every design has to work at. */
export const VIEWPORTS = [390, 768, 1440] as const;

export interface LabThresholds {
  /** Main content visible within this many milliseconds on a mid range mobile. */
  maxLcpMs: number;
  maxCls: number;
  maxAxeSerious: number;
}

export const DEFAULT_THRESHOLDS: LabThresholds = {
  maxLcpMs: 2500,
  maxCls: 0.1,
  maxAxeSerious: 0,
};

export interface LabResult {
  passed: boolean;
  /** Every reason it failed, so one run tells the whole story rather than the first problem only. */
  reasons: string[];
  lcpMs: number | null;
  cls: number | null;
  axeSerious: number;
  axeCritical: number;
  reducedMotionOk: boolean;
  viewportsOk: boolean;
  licenceOk: boolean;
  testedAt: string;
}

const ALLOWED_TO_SHIP = new Set(["MIT", "Apache-2.0", "BSD-3-Clause", "ISC", "GSAP-standard"]);

const READ_VITALS = `new Promise((resolve) => {
  let lcp = null, cls = 0;
  new PerformanceObserver((list) => {
    const entries = list.getEntries();
    const last = entries[entries.length - 1];
    if (last) lcp = last.startTime;
  }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) cls += entry.value;
  }).observe({ type: "layout-shift", buffered: true });
  setTimeout(() => resolve({ lcpMs: lcp, cls }), 1200);
})`;

/**
 * Reads how long the main content took to appear and how much the page moved while loading. Both come
 * from the browser's own measurements, not from our stopwatch, so they mean what Google means by them.
 */
const readVitals = async (page: Page): Promise<{ lcpMs: number | null; cls: number | null }> =>
  (await page.evaluate(READ_VITALS)) as { lcpMs: number | null; cls: number | null };

/**
 * Checks the pattern respects someone who has asked their device for less movement. We do not try to
 * detect every animation; we check the page looks the same a second apart, which is what a person who
 * gets motion sick actually cares about.
 */
const checkReducedMotion = async (browser: Browser, html: string): Promise<boolean> => {
  const context = await browser.newContext({ ...MOBILE_PROFILE, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    const first = await page.screenshot({ animations: "allow" });
    await page.waitForTimeout(1000);
    const second = await page.screenshot({ animations: "allow" });
    return Buffer.compare(first, second) === 0;
  } finally {
    await context.close();
  }
};

/** Checks nothing overflows sideways and the content is actually visible at each width. */
const checkViewports = async (browser: Browser, html: string): Promise<boolean> => {
  for (const width of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: "load" });
      const overflows = (await page.evaluate(
        `document.documentElement.scrollWidth > window.innerWidth + 1`,
      )) as boolean;
      const hasContent = (await page.evaluate(
        `(document.body.innerText ?? "").trim().length > 0`,
      )) as boolean;
      if (overflows || !hasContent) return false;
    } finally {
      await context.close();
    }
  }
  return true;
};

/**
 * Runs the whole lab against one candidate. The caller supplies the rendered test page, so the lab has
 * no opinion about how a pattern is built, only about whether the result is good enough to offer.
 *
 * Contexts are opened and closed one at a time on purpose: the worker shares a single Chromium and runs
 * one job at a time, and open contexts are what actually hold memory.
 */
export const runTestLab = async (
  browser: Browser,
  pattern: Pattern,
  html: string,
  thresholds: LabThresholds = DEFAULT_THRESHOLDS,
): Promise<LabResult> => {
  const reasons: string[] = [];

  const licenceOk = ALLOWED_TO_SHIP.has(pattern.licence);
  if (!licenceOk)
    reasons.push(
      `Licence ${pattern.licence} is not one we may ship. It must be rebuilt as our own code.`,
    );

  const measured = await (async () => {
    const context = await browser.newContext(MOBILE_PROFILE);
    try {
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: "load" });
      const vitals = await readVitals(page);
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      return {
        ...vitals,
        axeSerious: axe.violations.filter((v) => v.impact === "serious").length,
        axeCritical: axe.violations.filter((v) => v.impact === "critical").length,
      };
    } finally {
      await context.close();
    }
  })();
  const { lcpMs, cls, axeSerious, axeCritical } = measured;

  if (lcpMs !== null && lcpMs > thresholds.maxLcpMs)
    reasons.push(
      `Main content took ${Math.round(lcpMs)} milliseconds on a mid range mobile, over the ${thresholds.maxLcpMs} limit.`,
    );
  if (cls !== null && cls > thresholds.maxCls)
    reasons.push(`The page moved while loading, ${cls.toFixed(3)} against a limit of ${thresholds.maxCls}.`);
  if (axeSerious + axeCritical > thresholds.maxAxeSerious)
    reasons.push(`${axeSerious} serious and ${axeCritical} critical accessibility problems.`);

  const reducedMotionOk = await checkReducedMotion(browser, html);
  if (!reducedMotionOk)
    reasons.push("It keeps moving for someone who has asked their device for less movement.");

  const viewportsOk = await checkViewports(browser, html);
  if (!viewportsOk) reasons.push("It breaks at one of 390, 768 or 1440 pixels wide.");

  return {
    passed: reasons.length === 0,
    reasons,
    lcpMs,
    cls,
    axeSerious,
    axeCritical,
    reducedMotionOk,
    viewportsOk,
    licenceOk,
    testedAt: new Date().toISOString(),
  };
};

/** What the lab result means for the pattern's status, and why. */
export const verdictFor = (
  result: LabResult,
): { status: Pattern["status"]; reason: string | null } =>
  result.passed
    ? { status: "approved", reason: "Passed the test lab on speed, movement, access and licence." }
    : { status: "parked", reason: result.reasons.join(" ") };
