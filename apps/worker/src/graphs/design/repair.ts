// Repairing contrast after the fact, rather than asking again.
//
// The instruction not to invent a colour behind text was rewritten three times and ignored each time:
// a darkened brand orange, a cream nav link on white. An instruction is advice. This is not: the page
// is measured, and any text that fails is given a colour from the brand that passes against the
// background it actually sits on.
//
// Only the text colour is changed, never the background, because the background is what the designer
// chose and what the client will recognise. Changing text is the smallest edit that fixes the fault.

import type { Browser } from "playwright";
import { contrastRatio } from "./build-html";
import { MOBILE_PROFILE } from "./testlab";

/** What the page actually renders, read from the browser rather than guessed from the stylesheet. */
const READ_TEXT_COLOURS = `(() => {
  const out = [];
  const seen = new Set();
  for (const el of Array.from(document.querySelectorAll("body *"))) {
    const text = (el.textContent || "").trim();
    if (!text) continue;
    // Only elements that draw text themselves, not wrappers around other elements.
    const draws = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!draws) continue;

    const style = getComputedStyle(el);
    // Opacity anywhere above this element dims the text towards whatever is behind it. The declared
    // colour then means nothing: a cream heading at sixty percent on a dark ground is a mid grey, and
    // that is what a reader actually sees. Reading the declared colour alone missed every one of these.
    let opacity = 1, up = el;
    while (up) { opacity *= parseFloat(getComputedStyle(up).opacity || "1"); up = up.parentElement; }
    // Walk up for the first ancestor that actually paints a background.
    let bg = style.backgroundColor, node = el;
    while (bg === "rgba(0, 0, 0, 0)" || bg === "transparent") {
      node = node.parentElement;
      if (!node) { bg = "rgb(255, 255, 255)"; break; }
      bg = getComputedStyle(node).backgroundColor;
    }
    const size = parseFloat(style.fontSize);
    const bold = parseInt(style.fontWeight, 10) >= 700;
    // The accessibility rules allow a lower bar for large text.
    const large = size >= 24 || (size >= 18.66 && bold);

    const key = el.className + "|" + style.color + "|" + bg + "|" + opacity;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      selector: el.tagName.toLowerCase() + (el.className && typeof el.className === "string"
        ? "." + el.className.trim().split(/\\s+/).join(".")
        : ""),
      colour: style.color,
      background: bg,
      opacity,
      large,
    });
  }
  return out;
})()`;

const rgb = (value: string): [number, number, number] | null => {
  const m = value.match(/rgba?\((\d+),?\s*(\d+),?\s*(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

const hex = (c: [number, number, number]): string =>
  `#${c.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`;

/** What the eye actually sees when text at less than full opacity sits on a background. */
const blend = (fg: [number, number, number], bg: [number, number, number], alpha: number): string =>
  hex([0, 1, 2].map((i) => fg[i]! * alpha + bg[i]! * (1 - alpha)) as [number, number, number]);

/**
 * Anything that scrolls sideways has to be reachable by keyboard, or somebody who cannot use a mouse
 * cannot see what is in it. The brief asks for this and it is routinely forgotten on marquees and
 * card rows, so it is added here rather than asked for again.
 */
const FIX_SCROLLERS = `(() => {
  const fixed = [];
  for (const el of Array.from(document.querySelectorAll("*"))) {
    const style = getComputedStyle(el);
    const scrolls = /auto|scroll/.test(style.overflowX) || /auto|scroll/.test(style.overflowY);
    if (!scrolls) continue;
    if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) continue;
    if (el.hasAttribute("tabindex")) continue;
    if (el.querySelector("a, button, input, select, textarea")) continue;
    el.setAttribute("tabindex", "0");
    el.setAttribute("role", "region");
    if (!el.getAttribute("aria-label")) {
      const words = (el.textContent || "").trim().split(" ").filter(Boolean).slice(0, 6).join(" ");
      el.setAttribute("aria-label", words ? "Scrollable: " + words : "Scrollable area");
    }
    const first = String(el.className || "").trim().split(" ").filter(Boolean)[0];
    fixed.push(el.tagName.toLowerCase() + (first ? "." + first : ""));
  }
  return fixed;
})()`;

export interface RepairResult {
  html: string;
  /** What was changed, in plain words, so a repair is never silent. */
  changes: string[];
}

/**
 * Finds text that cannot be read against what is behind it and gives it a brand colour that can.
 *
 * The replacement is chosen from the brand palette plus white and black, picking the colour with the
 * best contrast against that exact background, so the page still looks like the client's brand.
 */
export const repairContrast = async (
  browser: Browser,
  html: string,
  brandColours: string[],
): Promise<RepairResult> => {
  // Same reasoning as the accessibility check: with reduced motion on, the page's own stylesheet
  // finishes its animations at once, so what is measured is what a reader settles on.
  const context = await browser.newContext({ ...MOBILE_PROFILE, reducedMotion: "reduce" });
  let scrollersFixed: string[];
  let withScrollers = html;
  let measured: {
    selector: string;
    colour: string;
    background: string;
    opacity: number;
    large: boolean;
  }[] = [];
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.waitForTimeout(600);
    scrollersFixed = (await page.evaluate(FIX_SCROLLERS)) as string[];
    if (scrollersFixed.length > 0)
      withScrollers =
        "<!doctype html>\n" + ((await page.evaluate(`document.documentElement.outerHTML`)) as string);
    measured = (await page.evaluate(READ_TEXT_COLOURS)) as typeof measured;
  } finally {
    await context.close();
  }

  const palette = [...new Set([...brandColours.map((c) => c.toLowerCase()), "#ffffff", "#000000"])];
  const rules: string[] = [];
  const changes: string[] = [];

  for (const item of measured) {
    const fgRaw = rgb(item.colour);
    const bgRaw = rgb(item.background);
    if (!fgRaw || !bgRaw) continue;
    const bg = hex(bgRaw);
    // Measured the way a reader sees it, with any dimming already applied.
    const fg = blend(fgRaw, bgRaw, Math.min(1, Math.max(0, item.opacity)));
    const floor = item.large ? 3 : 4.5;
    if (contrastRatio(fg, bg) >= floor) continue;

    const best = palette
      .map((candidate) => ({ candidate, ratio: contrastRatio(candidate, bg) }))
      .sort((a, b) => b.ratio - a.ratio)[0];
    if (!best || best.ratio < floor) continue;

    // Only the colour is changed. Opacity is left alone, because an element part way through an
    // entrance animation is dimmed on purpose and forcing it visible would remove the animation.
    rules.push(`${item.selector}{color:${best.candidate} !important}`);
    changes.push(
      `${item.selector}: ${fg} on ${bg}${item.opacity < 1 ? ` at ${Math.round(item.opacity * 100)} percent` : ""} could not be read, changed the text to ${best.candidate}.`,
    );
  }

  for (const where of scrollersFixed)
    changes.push(`${where}: a sideways scrolling area could not be reached by keyboard, so it can now.`);

  if (rules.length === 0) return { html: withScrollers, changes };

  // Appended last so it wins, and marked so anyone reading the page knows why it is there.
  const patch = `\n<style data-autopilot="contrast repair">\n${rules.join("\n")}\n</style>\n`;
  const repaired = withScrollers.includes("</body>")
    ? withScrollers.replace("</body>", `${patch}</body>`)
    : withScrollers + patch;
  return { html: repaired, changes };
};
