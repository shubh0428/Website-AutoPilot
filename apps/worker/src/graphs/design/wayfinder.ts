// Wayfinder: audits the experience of the pages a client already has, on the three screen sizes that
// matter. Read only. It never changes anything, it only reports what gets in the way.
//
// The checks here are measured, not guessed: tap target sizes, contrast, overflow, missing labels. The
// rules come from the vendored Hallmark and Vercel Web Interface Guidelines, restated as code so the
// result is the same every time and costs nothing to run.

import type { JobContext } from "../../runtime/context";
import { sharedChromiumForDesign } from "./browser";
import { VIEWPORTS } from "./testlab";
import { accessibilityProblems } from "./guard";

export interface UxIssue {
  /** What a client would call it. */
  title: string;
  detail: string;
  /** Which width it appears at, or "all" when it is not about size. */
  viewport: number | "all";
  severity: "high" | "medium" | "low";
  /** Where on the page, in words a non developer can act on. */
  where: string;
}

const AUDIT_PAGE = `(() => {
  const issues = [];
  const vw = window.innerWidth;

  // Anything wider than the screen means sideways scrolling, which feels broken on a phone.
  if (document.documentElement.scrollWidth > vw + 1) {
    const culprits = [];
    for (const el of Array.from(document.querySelectorAll("body *"))) {
      const r = el.getBoundingClientRect();
      if (r.width > vw + 1 || r.right > vw + 1) {
        culprits.push(el.tagName.toLowerCase() + (el.className ? "." + String(el.className).split(" ")[0] : ""));
        if (culprits.length >= 3) break;
      }
    }
    issues.push({
      title: "The page scrolls sideways",
      detail: "Something is wider than the screen, so the page slides left and right. " +
        (culprits.length ? "Look at: " + culprits.join(", ") + "." : ""),
      severity: "high",
      where: "the whole page",
    });
  }

  // Tap targets under 44 pixels are hard to hit with a thumb.
  if (vw <= 480) {
    let small = 0;
    for (const el of Array.from(document.querySelectorAll("a, button, input, select, [role=button]"))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.height < 44 || r.width < 44) small++;
    }
    if (small > 0)
      issues.push({
        title: small + " buttons or links are too small to tap",
        detail: "They are under 44 pixels, which is the smallest a thumb can hit reliably.",
        severity: small > 5 ? "high" : "medium",
        where: "buttons and links on the phone layout",
      });
  }

  // Body text under 16 pixels on a phone forces people to zoom.
  if (vw <= 480) {
    let tiny = 0;
    for (const el of Array.from(document.querySelectorAll("p, li, td")).slice(0, 400)) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size && size < 16) tiny++;
    }
    if (tiny > 3)
      issues.push({
        title: "The text is small on a phone",
        detail: tiny + " blocks of text are under 16 pixels, so people have to zoom in to read.",
        severity: "medium",
        where: "body text",
      });
  }

  // A form field with no label is guesswork for everyone and unusable with a screen reader.
  let unlabelled = 0;
  for (const el of Array.from(document.querySelectorAll("input, select, textarea"))) {
    if (el.type === "hidden" || el.type === "submit") continue;
    const id = el.getAttribute("id");
    const labelled = (id && document.querySelector('label[for="' + id + '"]')) ||
      el.closest("label") || el.getAttribute("aria-label") || el.getAttribute("aria-labelledby");
    if (!labelled) unlabelled++;
  }
  if (unlabelled > 0)
    issues.push({
      title: unlabelled + " form fields have no label",
      detail: "People cannot tell what to type, and screen readers cannot announce them.",
      severity: "high",
      where: "the forms on this page",
    });

  // Images with no alt text are invisible to search engines and to anyone using a screen reader.
  const imgs = Array.from(document.querySelectorAll("img"));
  const noAlt = imgs.filter((i) => !i.getAttribute("alt") || !i.getAttribute("alt").trim()).length;
  if (noAlt > 0)
    issues.push({
      title: noAlt + " of " + imgs.length + " images have no description",
      detail: "Search engines and screen readers cannot tell what these pictures show.",
      severity: noAlt > imgs.length / 2 ? "high" : "medium",
      where: "images on this page",
    });

  // Images with no size reserved make the page jump while it loads.
  const unsized = imgs.filter((i) => !i.getAttribute("width") || !i.getAttribute("height")).length;
  if (unsized > 2)
    issues.push({
      title: unsized + " images make the page jump while loading",
      detail: "No width and height are set, so everything moves as each picture arrives.",
      severity: "medium",
      where: "images on this page",
    });

  // More than one h1 confuses search engines about what the page is for.
  const h1s = document.querySelectorAll("h1").length;
  if (h1s === 0)
    issues.push({
      title: "This page has no main heading",
      detail: "Search engines and AI assistants use the main heading to work out what a page is about.",
      severity: "high",
      where: "the top of the page",
    });
  else if (h1s > 1)
    issues.push({
      title: "This page has " + h1s + " main headings",
      detail: "Only one is correct. More than one makes it unclear what the page is about.",
      severity: "medium",
      where: "the headings",
    });

  return issues;
})()`;

export const wayfinderGraph = async (ctx: JobContext): Promise<Record<string, unknown>> => {
  const { site, emitter, msg } = ctx;
  if (!site) throw new Error("Wayfinder needs a site");

  const input = (msg.input ?? {}) as { paths?: string[] };
  const paths = input.paths?.length ? input.paths : ["/"];

  await emitter?.status(
    "Wayfinder",
    "working",
    `Checking ${paths.length} page${paths.length === 1 ? "" : "s"} on phone, tablet and desktop.`,
  );

  const browser = await sharedChromiumForDesign();
  const issues: (UxIssue & { path: string })[] = [];

  for (const path of paths) {
    const url = new URL(path, site.url).toString();

    // One width at a time, closing each context before the next, to keep memory flat.
    for (const width of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width, height: width <= 480 ? 844 : 900 },
        isMobile: width <= 480,
        hasTouch: width <= 480,
        deviceScaleFactor: width <= 480 ? 2 : 1,
      });
      try {
        const page = await context.newPage();
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
        const found = (await page.evaluate(AUDIT_PAGE)) as Omit<UxIssue, "viewport">[];
        for (const issue of found) issues.push({ ...issue, viewport: width, path });
      } finally {
        await context.close();
      }
    }

    // Accessibility is read once per page: it does not change with the width.
    const html = await (async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      try {
        const page = await context.newPage();
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
        return await page.content();
      } finally {
        await context.close();
      }
    })();
    const access = await accessibilityProblems(browser, html);
    if (access.serious + access.critical > 0)
      issues.push({
        title: `${access.serious + access.critical} accessibility problems`,
        detail: access.summaries.slice(0, 5).join(". "),
        severity: "high",
        viewport: "all",
        where: "across the page",
        path,
      });
  }

  // The same problem at three widths is one problem, not three.
  const merged = new Map<string, UxIssue & { path: string; viewports: (number | "all")[] }>();
  for (const issue of issues) {
    const key = `${issue.path}::${issue.title}`;
    const existing = merged.get(key);
    if (existing) existing.viewports.push(issue.viewport);
    else merged.set(key, { ...issue, viewports: [issue.viewport] });
  }

  const rank = { high: 0, medium: 1, low: 2 } as const;
  const ranked = [...merged.values()].sort((a, b) => rank[a.severity] - rank[b.severity]);

  const high = ranked.filter((i) => i.severity === "high").length;
  await emitter?.emit(
    "Wayfinder",
    "finding",
    ranked.length === 0
      ? "I checked your pages on phone, tablet and desktop and found nothing getting in the way."
      : `I found ${ranked.length} things getting in the way on your pages, ${high} of them important.`,
    { payload: { issues: ranked.slice(0, 20) } },
  );

  return { pagesChecked: paths.length, issues: ranked, highCount: high };
};
