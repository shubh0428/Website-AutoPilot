// Guard: the guardrails from docs/design-studio/DESIGN_STUDIO.md, enforced in code.
//
// This runs before any approval request is created. A design that fails any guardrail goes back to
// Composer with the reason and is never shown to a client. These are not scores to weigh up; a single
// failure stops the design.

import { AxeBuilder } from "@axe-core/playwright";
import type { Browser } from "playwright";
import { MOBILE_PROFILE } from "./testlab";

export interface Baseline {
  /** What the page is today, so we can prove a redesign did not make things worse. */
  lcpMs: number;
  botWordCount: number;
  headingCount: number;
}

export interface GuardrailResult {
  name: string;
  passed: boolean;
  detail: string;
}

export interface GuardReport {
  passed: boolean;
  results: GuardrailResult[];
  /** Plain sentences the client, or Composer, can act on. */
  failures: string[];
}

/** Speed may not regress by more than this fraction of the current page. */
export const MAX_LCP_REGRESSION = 0.05;
export const MAX_LCP_MS = 2500;
export const MAX_CLS = 0.1;

/** How many times something may flash per second before it risks triggering a seizure. */
export const MAX_FLASHES_PER_SECOND = 3;

export interface MeasuredPage {
  lcpMs: number | null;
  cls: number | null;
  botWordCount: number;
  headingCount: number;
  textInCanvasOrImageOnly: string[];
  flashesPerSecond: number;
  logoAltered: boolean;
  unapprovedLicences: string[];
}

/**
 * Turns a measured page into a pass or fail against the baseline. Kept apart from the browser work so
 * the rules themselves can be tested without launching anything.
 */
export const checkGuardrails = (page: MeasuredPage, baseline: Baseline): GuardReport => {
  const results: GuardrailResult[] = [];
  const add = (name: string, passed: boolean, detail: string) => results.push({ name, passed, detail });

  const lcp = page.lcpMs;
  if (lcp === null) {
    add("Speed", false, "The main content never appeared, so speed could not be measured.");
  } else {
    const limit = Math.max(MAX_LCP_MS, baseline.lcpMs * (1 + MAX_LCP_REGRESSION));
    add(
      "Speed",
      lcp <= MAX_LCP_MS && lcp <= limit,
      lcp <= limit
        ? `Main content in ${Math.round(lcp)} milliseconds on a mobile, against ${Math.round(baseline.lcpMs)} today.`
        : `Main content took ${Math.round(lcp)} milliseconds, slower than the ${Math.round(limit)} allowed.`,
    );
  }

  add(
    "Layout stability",
    page.cls !== null && page.cls <= MAX_CLS,
    page.cls === null
      ? "Movement while loading could not be measured."
      : `The page moved ${page.cls.toFixed(3)} while loading, limit ${MAX_CLS}.`,
  );

  add(
    "Readable by search engines",
    page.botWordCount >= baseline.botWordCount,
    page.botWordCount >= baseline.botWordCount
      ? `${page.botWordCount} words readable by a search engine, against ${baseline.botWordCount} today.`
      : `Only ${page.botWordCount} words are readable, down from ${baseline.botWordCount}. Text has been lost.`,
  );

  add(
    "Headings kept",
    page.headingCount >= baseline.headingCount,
    page.headingCount >= baseline.headingCount
      ? `${page.headingCount} headings, against ${baseline.headingCount} today.`
      : `Only ${page.headingCount} headings, down from ${baseline.headingCount}.`,
  );

  add(
    "No text trapped in pictures",
    page.textInCanvasOrImageOnly.length === 0,
    page.textInCanvasOrImageOnly.length === 0
      ? "All key text is real text."
      : `Text only exists inside a picture or canvas: ${page.textInCanvasOrImageOnly.join(", ")}.`,
  );

  add(
    "Safe flashing",
    page.flashesPerSecond <= MAX_FLASHES_PER_SECOND,
    `${page.flashesPerSecond} flashes per second, limit ${MAX_FLASHES_PER_SECOND}.`,
  );

  add(
    "Logo untouched",
    !page.logoAltered,
    page.logoAltered ? "The logo has been changed, which is never allowed." : "The logo is unchanged.",
  );

  add(
    "Licences",
    page.unapprovedLicences.length === 0,
    page.unapprovedLicences.length === 0
      ? "Every part comes from a source we may ship."
      : `Sources we may not ship: ${page.unapprovedLicences.join(", ")}.`,
  );

  const failures = results.filter((r) => !r.passed).map((r) => r.detail);
  return { passed: failures.length === 0, results, failures };
};

const READ_TEXT = `(() => {
  const text = (document.body.innerText ?? "").trim();
  const words = text ? text.split(/\\s+/).length : 0;
  const headings = document.querySelectorAll("h1, h2, h3, h4, h5, h6").length;
  const trapped = [];
  if (document.querySelector("canvas") && words < 20)
    trapped.push("the page is mostly canvas with almost no real text");
  if (document.querySelector("h1") === null) trapped.push("there is no heading in the HTML at all");
  return { botWordCount: words, headingCount: headings, textInCanvasOrImageOnly: trapped };
})()`;

/**
 * Counts the words and headings a search engine or an AI would actually read. Scripts are switched off,
 * because that is how a crawler that does not run JavaScript sees the page.
 */
export const readableText = async (
  browser: Browser,
  html: string,
): Promise<{ botWordCount: number; headingCount: number; textInCanvasOrImageOnly: string[] }> => {
  const context = await browser.newContext({ ...MOBILE_PROFILE, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    return (await page.evaluate(READ_TEXT)) as {
      botWordCount: number;
      headingCount: number;
      textInCanvasOrImageOnly: string[];
    };
  } finally {
    await context.close();
  }
};

/**
 * Serious and critical accessibility problems. Any of either stops the design.
 *
 * The summaries name the element and, for a contrast failure, the exact two colours. Reporting only
 * "contrast problems" told nobody which colours to stop using, and left us guessing at the cause
 * twice over. A rejection has to say enough to act on.
 */
export const accessibilityProblems = async (
  browser: Browser,
  html: string,
): Promise<{ serious: number; critical: number; summaries: string[] }> => {
  // Measured with reduced motion on, which the page's own stylesheet turns into instant animations,
  // so every element sits at the state a reader ends up seeing. Without this, anything part way
  // through an entrance animation is read at zero opacity and reported as unreadable text, which is
  // a fault in the measurement rather than in the design.
  const context = await browser.newContext({ ...MOBILE_PROFILE, reducedMotion: "reduce" });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.waitForTimeout(600);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const bad = axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical");

    const summaries = bad.flatMap((v) =>
      v.nodes.slice(0, 4).map((n) => {
        const where = n.target.join(" ");
        // axe states the two colours and the ratio inside its explanation; pull them out so the
        // message names the actual problem rather than its category.
        const detail = (n.failureSummary ?? "")
          .split("\n")
          .map((line) => line.trim())
          .find((line) => /contrast|colour|color/i.test(line));
        return detail ? `${v.help} at ${where}: ${detail}` : `${v.help} at ${where}`;
      }),
    );

    return {
      serious: bad.filter((v) => v.impact === "serious").length,
      critical: bad.filter((v) => v.impact === "critical").length,
      summaries: [...new Set(summaries)].slice(0, 8),
    };
  } finally {
    await context.close();
  }
};
