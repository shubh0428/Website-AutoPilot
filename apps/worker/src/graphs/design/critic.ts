// Critic: scores a design option before any client sees it, and rejects anything that is not good
// enough. This is the gate that stops us showing work we would be embarrassed by.
//
// Two halves on purpose. The checks that can be measured are measured in code here, cheaply and the
// same way every time. Only the parts that genuinely need judgement go to a model.

import type { BrandKit, DesignDirection } from "@autopilot/design-brain";

export interface CriticScores {
  /** Each 0 to 10. */
  brandFit: number;
  hierarchy: number;
  typography: number;
  spacing: number;
  motionTaste: number;
  /** How free of machine made giveaways it is. 10 means none found. */
  originality: number;
}

export interface CriticVerdict {
  scores: CriticScores;
  overall: number;
  passed: boolean;
  tellsFound: string[];
  reasons: string[];
}

/** Below this, a client never sees it. Set where a design is clearly presentable, not merely passable. */
export const CRITIC_THRESHOLD = 6.5;

/** The measurable giveaways, found by reading the page rather than asking a model about it. */
export const findAiTells = (html: string, css: string): string[] => {
  const found: string[] = [];
  const all = `${html}\n${css}`;
  const lower = all.toLowerCase();

  // The purple to blue gradient that every generated page seems to reach for.
  if (/linear-gradient\([^)]*(#?(6366f1|8b5cf6|a855f7|7c3aed)|purple|violet)[^)]*(blue|#?(3b82f6|2563eb))/i.test(all))
    found.push("A purple to blue gradient");
  if (/background-clip:\s*text/i.test(css) && /gradient/i.test(css))
    found.push("Gradient text on a heading");

  // One geometric sans doing every job.
  const fonts = [...all.matchAll(/font-family:\s*([^;}"']+)/gi)].map((m) => (m[1] ?? "").toLowerCase());
  if (fonts.length > 0 && fonts.every((f) => f.includes("inter")))
    found.push("Inter used for everything, heading and body alike");

  // Cards inside cards, each with its own border and shadow.
  if (/<div[^>]*class="[^"]*card[^"]*"[^>]*>[\s\S]{0,400}?<div[^>]*class="[^"]*card/i.test(html))
    found.push("Cards nested inside cards");

  // Emoji doing the job of a bullet or an icon.
  if (/<li[^>]*>\s*[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(html))
    found.push("Emoji used as bullet points");

  for (const phrase of [
    "elevate your brand",
    "unlock your potential",
    "seamless experience",
    "take it to the next level",
    "transform your business",
    "cutting edge solutions",
    "we are passionate about",
  ])
    if (lower.includes(phrase)) found.push(`Generic copy: "${phrase}"`);

  // Three identical feature cards with a rounded icon on top.
  const featureCards = html.match(/<div[^>]*class="[^"]*(feature|card)[^"]*"/gi) ?? [];
  if (featureCards.length === 3 && /border-radius:\s*(9999px|50%)/i.test(css))
    found.push("Three identical feature cards with a round icon on top");

  if (/backdrop-filter:\s*blur/i.test(css) && (css.match(/backdrop-filter/gi) ?? []).length > 3)
    found.push("Glassmorphism applied to everything");

  // The same rounded corner on every single element.
  const radii = [...css.matchAll(/border-radius:\s*([^;}]+)/gi)].map((m) => (m[1] ?? "").trim());
  if (radii.length > 5 && new Set(radii).size === 1 && radii[0] === "8px")
    found.push("Every element rounded to exactly 8 pixels");

  return [...new Set(found)];
};

const hex6 = (hex: string): [number, number, number] | null => {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h.slice(0, 6);
  if (full.length !== 6 || !/^[0-9a-f]{6}$/i.test(full)) return null;
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
};

/** Hue in degrees and saturation as a fraction, which is how a designer thinks about a colour. */
const hueSat = (rgb: [number, number, number]): { hue: number; sat: number } => {
  const [r, g, b] = rgb.map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const light = (max + min) / 2;
  if (delta === 0) return { hue: 0, sat: 0 };
  const sat = delta / (1 - Math.abs(2 * light - 1));
  const hue =
    max === r
      ? 60 * (((g - b) / delta) % 6)
      : max === g
        ? 60 * ((b - r) / delta + 2)
        : 60 * ((r - g) / delta + 4);
  return { hue: (hue + 360) % 360, sat };
};

/** Colours with almost no colour in them are structure, not a brand decision. */
const NEUTRAL_SATURATION = 0.12;
/** How far round the colour wheel still counts as the same colour, lighter or darker. */
const SAME_HUE_DEGREES = 20;

/**
 * Whether a colour belongs to the brand.
 *
 * Not an exact match. A designer builds a page from tints and shades of the brand colours, a paler
 * cream for a panel, a lighter orange for a hover. Demanding the exact token would reject every
 * competent design, which is what happened the first time this ran: three good pages were thrown away
 * over a warm off white. What must not happen is a colour from outside the palette entirely.
 */
export const belongsToBrand = (colour: string, brand: string[]): boolean => {
  const rgb = hex6(colour);
  if (!rgb) return true;
  if (brand.some((b) => b.toLowerCase() === colour.toLowerCase())) return true;
  const { hue, sat } = hueSat(rgb);
  if (sat < NEUTRAL_SATURATION) return true;
  return brand.some((b) => {
    const brgb = hex6(b);
    if (!brgb) return false;
    const other = hueSat(brgb);
    if (other.sat < NEUTRAL_SATURATION) return false;
    const apart = Math.abs(hue - other.hue);
    return Math.min(apart, 360 - apart) <= SAME_HUE_DEGREES;
  });
};

export const findBrandBreaches = (css: string, kit: BrandKit | null): string[] => {
  if (!kit) return [];
  const breaches: string[] = [];

  const allowed = new Set(
    Object.values(kit.colourTokens).map((c) => c.toLowerCase().replace(/\s/g, "")),
  );
  if (allowed.size > 0) {
    const brand = [...allowed];
    const used = [...css.matchAll(/#[0-9a-f]{3,8}\b/gi)].map((m) => m[0]);
    for (const colour of new Set(used))
      if (!belongsToBrand(colour, brand))
        breaches.push(`Colour ${colour} is not in the brand kit`);
  }

  const kitFonts = [kit.fonts.heading, kit.fonts.body]
    .filter(Boolean)
    .map((f) => f.toLowerCase());
  if (kitFonts.length > 0) {
    const used = [...css.matchAll(/font-family:\s*([^;}]+)/gi)].map((m) => m[1] ?? "");
    for (const family of new Set(used)) {
      // Kept in the author's own case, so the message names the font the way they wrote it.
      const named = (family.split(",")[0] ?? "").replace(/["']/g, "").trim();
      if (!named) continue;
      const generic = ["system-ui", "sans-serif", "serif", "monospace", "inherit", "ui-sans-serif"].includes(
        named.toLowerCase(),
      );
      if (!generic && !kitFonts.some((f) => named.toLowerCase().includes(f)))
        breaches.push(`Font ${named} is not in the brand kit`);
    }
  }

  return [...new Set(breaches)].slice(0, 10);
};

/** Turns the measurable findings into a verdict. Scores from a model are blended in by the caller. */
export const scoreOption = (
  html: string,
  css: string,
  direction: DesignDirection,
  kit: BrandKit | null,
  judgement?: Partial<CriticScores>,
): CriticVerdict => {
  const tellsFound = findAiTells(html, css);
  const breaches = findBrandBreaches(css, kit);
  const reasons: string[] = [];

  // Each giveaway costs two points, so three of them alone fail the option.
  const originality = Math.max(0, 10 - tellsFound.length * 2);
  const brandFit = Math.max(0, (judgement?.brandFit ?? 8) - breaches.length * 2);

  const scores: CriticScores = {
    brandFit,
    hierarchy: judgement?.hierarchy ?? 7,
    typography: judgement?.typography ?? 7,
    spacing: judgement?.spacing ?? 7,
    motionTaste: judgement?.motionTaste ?? 7,
    originality,
  };

  const overall =
    (scores.brandFit + scores.hierarchy + scores.typography + scores.spacing + scores.motionTaste + scores.originality) / 6;

  if (tellsFound.length > 0) reasons.push(`Machine made giveaways found: ${tellsFound.join(", ")}.`);
  if (breaches.length > 0) reasons.push(`Outside the brand kit: ${breaches.join(", ")}.`);
  if (overall < CRITIC_THRESHOLD)
    reasons.push(`Scored ${overall.toFixed(1)} out of 10, below the ${CRITIC_THRESHOLD} we will show.`);

  // A brand breach is never acceptable, however pretty the result.
  const passed = overall >= CRITIC_THRESHOLD && breaches.length === 0;
  return { scores, overall, passed, tellsFound, reasons };
};
