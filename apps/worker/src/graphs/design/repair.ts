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

    const key = el.className + "|" + style.color + "|" + bg;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      selector: el.tagName.toLowerCase() + (el.className && typeof el.className === "string"
        ? "." + el.className.trim().split(/\\s+/).join(".")
        : ""),
      colour: style.color,
      background: bg,
      large,
    });
  }
  return out;
})()`;

const toHex = (value: string): string | null => {
  const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return null;
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
};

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
  const context = await browser.newContext(MOBILE_PROFILE);
  let measured: { selector: string; colour: string; background: string; large: boolean }[] = [];
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: "load" });
    measured = (await page.evaluate(READ_TEXT_COLOURS)) as typeof measured;
  } finally {
    await context.close();
  }

  const palette = [...new Set([...brandColours.map((c) => c.toLowerCase()), "#ffffff", "#000000"])];
  const rules: string[] = [];
  const changes: string[] = [];

  for (const item of measured) {
    const fg = toHex(item.colour);
    const bg = toHex(item.background);
    if (!fg || !bg) continue;
    const floor = item.large ? 3 : 4.5;
    if (contrastRatio(fg, bg) >= floor) continue;

    const best = palette
      .map((candidate) => ({ candidate, ratio: contrastRatio(candidate, bg) }))
      .sort((a, b) => b.ratio - a.ratio)[0];
    if (!best || best.ratio < floor) continue;

    rules.push(`${item.selector}{color:${best.candidate} !important}`);
    changes.push(
      `${item.selector}: ${fg} on ${bg} could not be read, changed the text to ${best.candidate}.`,
    );
  }

  if (rules.length === 0) return { html, changes: [] };

  // Appended last so it wins, and marked so anyone reading the page knows why it is there.
  const patch = `\n<style data-autopilot="contrast repair">\n${rules.join("\n")}\n</style>\n`;
  const repaired = html.includes("</body>")
    ? html.replace("</body>", `${patch}</body>`)
    : html + patch;
  return { html: repaired, changes };
};
