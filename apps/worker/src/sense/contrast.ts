// Reading the colours out of what the accessibility check measured.
//
// axe knows the exact foreground, background and ratio for every contrast failure, but reports them
// inside a sentence written for a person:
//
//   "Element has insufficient color contrast of 2.84 (foreground color: #999999, background color:
//    #ffffff, font size: 12.0pt (16px), font weight: normal). Expected contrast ratio of 4.5:1"
//
// Keeping only the count, which is what we did, meant a contrast fix had to invent a replacement
// colour, and inventing a colour means inventing somebody's brand. Everything needed to repair it
// properly is in that sentence, so it is read out and kept.

/** One element the check measured, with everything a fix needs to choose a new colour. */
export interface MeasuredContrast {
  selector: string;
  foreground?: string;
  background?: string;
  ratio?: number;
  fontSizePx?: number;
  bold?: boolean;
}

/** Nodes kept per page. Enough to fix a page, few enough that a bad page cannot bloat the row. */
export const MAX_MEASURED_NODES = 40;

/** A colour as axe writes it: #rgb, #rrggbb or #rrggbbaa. */
const COLOUR = /#[0-9a-f]{3,8}\b/i;

const after = (text: string, label: string): string | undefined => {
  const at = text.toLowerCase().indexOf(label);
  if (at < 0) return undefined;
  return COLOUR.exec(text.slice(at, at + 80))?.[0];
};

/**
 * Pulls the measured values out of one axe node.
 *
 * Every field is optional on purpose. axe words this summary differently for different failures,
 * and a fix that acts on a half read sentence is worse than one that declines, so anything not
 * found with certainty is simply left out and the fixer treats it as not measured.
 */
export function measuredContrast(node: {
  target?: unknown[];
  failureSummary?: string | null;
  any?: { data?: unknown; message?: string }[];
}): MeasuredContrast {
  const selector = (node.target ?? [])
    .map((t) => (Array.isArray(t) ? t.join(" ") : String(t)))
    .join(" ")
    .trim();

  // The structured form when axe provides it, which is exact and needs no reading.
  for (const check of node.any ?? []) {
    const data = check.data as
      | {
          fgColor?: string;
          bgColor?: string;
          contrastRatio?: number;
          fontSize?: string;
          fontWeight?: string;
        }
      | undefined;
    if (data?.fgColor && data?.bgColor) {
      const px = /([\d.]+)px/.exec(data.fontSize ?? "");
      return {
        selector,
        foreground: data.fgColor,
        background: data.bgColor,
        ratio: typeof data.contrastRatio === "number" ? data.contrastRatio : undefined,
        fontSizePx: px ? Number(px[1]) : undefined,
        bold: data.fontWeight ? /bold|[6-9]00/.test(data.fontWeight) : undefined,
      };
    }
  }

  // Otherwise read the sentence, which is all older versions give.
  const text = `${node.failureSummary ?? ""} ${(node.any ?? []).map((c) => c.message ?? "").join(" ")}`;
  if (!text.trim()) return { selector };
  const ratio = /contrast of ([\d.]+)/i.exec(text)?.[1];
  const size = /font size: ([\d.]+)pt \(([\d.]+)px\)/i.exec(text)?.[2];
  return {
    selector,
    foreground: after(text, "foreground color"),
    background: after(text, "background color"),
    ratio: ratio ? Number(ratio) : undefined,
    fontSizePx: size ? Number(size) : undefined,
    bold: /font weight: (bold|[6-9]00)/i.test(text) ? true : undefined,
  };
}
