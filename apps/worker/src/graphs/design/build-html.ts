// Turning a blueprint into a real page.
//
// The model writes the markup, but it is never trusted with the rules. The brand kit, the banned
// giveaways, the required sections and the text that has to stay readable are all assembled here and
// given as a contract. Whatever comes back is then checked by the Critic and the Guard, so a model that
// ignores the contract simply fails rather than reaching a client.

import type { BandPlan } from "@autopilot/core";
import type { DesignContextResult } from "@autopilot/design-brain";
import type { JobContext } from "../../runtime/context";
import { briefInstruction } from "./plan";
import { untrusted } from "../../runtime/llm";
import type { OptionLabel } from "./composer";

/** What the page is about, taken from the client's real site rather than invented. */
export interface PageFacts {
  businessName: string;
  pageTitle: string;
  headings: string[];
  paragraphs: string[];
  images: { src: string; alt: string }[];
  links: { href: string; text: string }[];
}

const MOTION_BRIEF: Record<OptionLabel, string> = {
  calm: "Almost no movement. Content is simply present. Use motion only to soften a section appearing.",
  lively: "Gentle movement as sections come into view, under 400 milliseconds, never blocking reading.",
  bold: "Confident movement with a clear reveal on the main sections, always with a still fallback.",
};

/**
 * Builds the instruction for one option. Everything the design must obey is stated here, including the
 * exact sections and the words that must survive, so that nothing depends on the model remembering.
 */
const luminance = (hex: string): number => {
  const h = hex.replace("#", "");
  const full =
    h.length === 3
      ? h
          .split("")
          .map((c) => c + c)
          .join("")
      : h.slice(0, 6);
  const channels = [full.slice(0, 2), full.slice(2, 4), full.slice(4, 6)].map((pair) => {
    const v = Number.parseInt(pair, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};

/** How far apart two colours are to the eye. 4.5 is the floor for body text. */
export const contrastRatio = (a: string, b: string): number => {
  const [la, lb] = [luminance(a), luminance(b)];
  const [light, dark] = la > lb ? [la, lb] : [lb, la];
  return (light + 0.05) / (dark + 0.05);
};

/**
 * The colour pairs from this brand that actually pass, worked out here rather than left to the model.
 *
 * Every option was being rejected for contrast even after the rule was spelled out, because judging a
 * ratio by eye is not something to ask of a writer. Giving it the pairs that pass turns a judgement
 * call into a list to choose from.
 */
export const safePairs = (
  colours: string[],
): { background: string; text: string; ratio: number }[] => {
  const brand = new Set(colours.map((c) => c.toLowerCase()));
  const palette = [...new Set([...colours.map((c) => c.toLowerCase()), "#ffffff", "#000000"])];
  const pairs: { background: string; text: string; ratio: number; brandness: number }[] = [];
  for (const background of palette)
    for (const text of palette) {
      if (background === text) continue;
      const ratio = contrastRatio(background, text);
      if (ratio < 4.5) continue;
      // A pair made of the client's own colours is worth more than pure black on white, which passes
      // every test and looks like nobody chose it. Sorting on ratio alone pushed the brand's own
      // pairing off the end of the list, so the only safe choices offered were black and white.
      const brandness = (brand.has(background) ? 1 : 0) + (brand.has(text) ? 1 : 0);
      pairs.push({ background, text, ratio: Math.round(ratio * 10) / 10, brandness });
    }
  return pairs
    .sort((a, b) => b.brandness - a.brandness || b.ratio - a.ratio)
    .slice(0, 16)
    .map(({ background, text, ratio }) => ({ background, text, ratio }));
};

/**
 * The part of the instruction that is identical for every section of a page: the business, the style,
 * the brand, the client's real content and the rules. Sent as the system text and cached, so a nine
 * section page pays for it once rather than nine times.
 */
export const staticBrief = (
  context: DesignContextResult,
  option: OptionLabel,
  facts: PageFacts,
): string => {
  const direction = context.directions[0]?.direction;
  const kit = context.brandKit;
  const colours = kit
    ? Object.entries(kit.colourTokens)
        .map(([name, value]) => `${name}: ${value}`)
        .join(", ")
    : "none recorded, so use neutrals only";

  const pairs = safePairs(Object.values(kit?.colourTokens ?? {}));
  const pairLines = pairs
    .map((p) => `- text ${p.text} on background ${p.background} (contrast ${p.ratio} to 1)`)
    .join("\n");

  return `You are a senior design engineer. You rebuild real pages for real businesses. You never invent
facts about a business. You never use an em dash or an en dash. You reply with the two delimited blocks
you are asked for and nothing else.

THE BUSINESS
Name: ${facts.businessName}
Industry: ${context.industry.name}
Who buys: ${context.industry.audience}
What makes them trust a site: ${context.industry.trustSignals.join("; ")}

THE STYLE: ${direction?.name ?? "unspecified"}
${direction?.summary ?? ""}
Type: ${direction?.typePairing ?? ""}
Colour: ${direction?.colourApproach ?? ""}
Spacing: ${direction?.spacingDensity ?? ""}
Images: ${direction?.imageTreatment ?? ""}

MOVEMENT FOR THIS VERSION (${option})
${MOTION_BRIEF[option]}

THE BRAND, WHICH YOU MAY NOT GO OUTSIDE
Colours: ${colours}
You may use lighter and darker versions of these, and plain white, black and grey. Never a colour from
outside this palette.
Heading font: ${kit?.fonts.heading || "not recorded, use a serif"}
Body font: ${kit?.fonts.body || "not recorded, use a plain sans"}
Tone: ${kit?.toneOfVoice || "plain and direct"}
Do: ${kit?.dos.join("; ") || "none recorded"}
Do not: ${kit?.donts.join("; ") || "none recorded"}

THE REAL CONTENT YOU MUST USE
These are the real words and pictures from the existing page. Reuse them, reorder them, shorten them.
Never invent a fact, a number, a price, an award, a testimonial or a client name. If a section needs
content that does not exist, write a plain placeholder saying what the business needs to supply.

Page title: ${facts.pageTitle}
Headings:
${untrusted("existing page headings", facts.headings.join("\n"), 2000)}
Paragraphs:
${untrusted("existing page copy", facts.paragraphs.join("\n\n"), 5000)}
Images (use these exact src values):
${facts.images.map((i) => `${i.src} (alt: ${i.alt})`).join("\n").slice(0, 1500)}
Links (use these exact href values):
${facts.links.map((l) => `${l.href} (${l.text})`).join("\n").slice(0, 1500)}

RULES FOR EVERY SECTION
1. Every image has real alt text, and width and height so the page does not jump.
2. All key text is real HTML text, never inside canvas, an image or a background.
3. Only the brand fonts above, plus a generic fallback.
4. Scope every CSS rule to the section's own class so it cannot affect the rest of the page.
5. No script tags, no external stylesheets, no web font imports.

ACCESSIBILITY, WHICH IS CHECKED AND WILL REJECT THE SECTION
These are not suggestions. The section is run through an accessibility checker and anything serious
sends it back.
6. Contrast. Use ONLY these combinations for text, which have been measured and pass. Any other pair
   will be rejected. Do not guess at a new one.
${pairLines || "- text #000000 on background #ffffff (contrast 21 to 1)"}
   This applies to EVERY surface that sits behind text, not just the page background. A band, a panel,
   a card, a button, a footer, an overlay on a photograph: whichever of these holds text, its colour
   must be exactly one of the background colours listed above, and the text on it exactly the colour
   paired with it. Never invent a new shade to sit behind text, however close it looks. A mid grey
   panel with pale text on it is the single most common reason a design is rejected.
   A colour behind text must be exactly one of the listed backgrounds. Never darken, lighten or adjust
   it, even slightly: a shade that looks the same can turn a pair that passes into one that fails.
   Decoration that holds no text, a rule, a border, a block of colour, may be any brand tint you like.
7. Anything that scrolls sideways, a carousel, a row of cards, any element with overflow set to auto or
   scroll, must be reachable by keyboard: give it tabindex="0" and an aria-label saying what it holds.
8. If an element has an aria-label, that label must start with the words a person can actually see on
   it. A button reading "Book a visit" may not be labelled "Contact us".
9. Every control is a real button or a real link with real text in it. An icon on its own needs
   visually hidden text.
10. One landmark per section at most, and heading levels in order, never skipping a level.

NEVER DO THESE, THEY ARE AUTOMATICALLY REJECTED
${(direction?.bannedTells ?? []).map((t) => `- ${t}`).join("\n")}

HOW TO REPLY, EVERY TIME
Return exactly these blocks and nothing else, no commentary, no code fences:

<<<CSS>>>
...the CSS for this section only...
<<<HTML>>>
...the markup for this section only, one top level element...
<<<END>>>`;
};

/** The small part that changes: which section to write next. */
export const sectionAsk = (
  section: { order: number; sectionType: string; copyGoal: string; requiredContent: string; seoNotes: string },
  pattern: { name: string; description: string; mobileBehaviour: string } | undefined,
  earlierSections: string[],
  /** What the client asked for, when they briefed this band. Their words win over our defaults. */
  clientBrief?: { name: string; instruction: string; currentText: string | null },
): string =>
  `Write section number ${section.order} of the page: ${clientBrief?.name ?? section.sectionType}.
Goal: ${section.copyGoal}
It needs: ${section.requiredContent}
Must stay readable by a search engine: ${section.seoNotes}
Pattern to follow: ${pattern ? `${pattern.name}. ${pattern.description} On a phone: ${pattern.mobileBehaviour}` : "a plain, sensible treatment"}
${section.order === 1 ? "This section carries the only h1 on the page, as real text." : "Use h2 or h3 here. Never a second h1."}
${earlierSections.length ? `Already written above this one: ${earlierSections.join(", ")}. Do not repeat them.` : "This is the first section on the page."}
${
  clientBrief
    ? `\nWHAT THE CLIENT ASKED FOR, FOR THIS PART
Their words decide what this part says. Everything above is how to treat it, not what to say. Where
the two disagree, the client wins.
${clientBrief.instruction}
${clientBrief.currentText ? `\nWhat this part says on their site today:\n${clientBrief.currentText.slice(0, 600)}` : ""}`
    : ""
}

Reply with exactly this, and nothing else, no commentary, no code fences:

<<<CSS>>>
...the CSS for this section only...
<<<HTML>>>
...the markup for this section only, one top level element...
<<<END>>>`;

export interface BuiltPage {
  html: string;
  css: string;
}

/**
 * Reads the model's reply.
 *
 * Deliberately not JSON. A full page of markup inside a JSON string has to be escaped perfectly over
 * thousands of characters, and one truncated or unescaped quote loses the whole reply. Delimiters cost
 * nothing to produce and survive a reply that was cut short: if the closing marker is missing we still
 * have everything written up to that point.
 */
export const parseBuilt = (text: string): BuiltPage => {
  const cssStart = text.indexOf("<<<CSS>>>");
  const htmlStart = text.indexOf("<<<HTML>>>");
  if (cssStart === -1 || htmlStart === -1 || htmlStart < cssStart)
    throw new Error("the model did not return a page in the format asked for");

  const css = text.slice(cssStart + "<<<CSS>>>".length, htmlStart).trim();
  const endIndex = text.indexOf("<<<END>>>", htmlStart);
  const html = text
    .slice(htmlStart + "<<<HTML>>>".length, endIndex === -1 ? undefined : endIndex)
    .trim();

  if (!html) throw new Error("the model returned no markup");
  // A reply cut off mid tag would render as broken markup, so it is rejected rather than shown.
  if (endIndex === -1 && !/<\/\w+>\s*$/.test(html))
    throw new Error("the model's reply was cut off before the page was finished");
  return { html, css };
};

/** Wraps the markup into a complete document, so it can be rendered and measured on its own. */
export const wrapPage = (built: BuiltPage, title: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${built.css}</style>
</head>
<body>
${built.html}
</body>
</html>`;

/** The base every generated page sits on, so a section never has to restate it. */
const BASE_CSS = `*,*::before,*::after{box-sizing:border-box}
body{margin:0}
img,svg,video{max-width:100%;height:auto;display:block}
@media (prefers-reduced-motion: reduce){
  *,*::before,*::after{animation-duration:.01ms !important;animation-iteration-count:1 !important;transition-duration:.01ms !important;scroll-behavior:auto !important}
}`;

/**
 * Builds one option a section at a time.
 *
 * Asking for a whole page in one reply failed every time: the markup ran past the token limit and was
 * cut off mid tag, and each attempt cost over a pound before we found that out. A section is small
 * enough to always finish, the cost is visible per section rather than per page, and a run can be
 * stopped part way without throwing away everything already built.
 */
export const buildOptionHtml = async (
  ctx: JobContext,
  context: DesignContextResult,
  option: OptionLabel,
  patterns: { sectionType: string; patternId: string }[],
  facts: PageFacts,
  /**
   * The client's own running order, when they briefed this page. The bands they listed decide what
   * gets built and in what order; the blueprint only decides how each band is treated.
   */
  bands: BandPlan[] | null,
  /**
   * Which model drafts the sections. The mid model is the default: a single section is well scoped
   * work, and the Critic, the guardrails and the vendored skills already catch weak output, so the
   * strong model is spent on judgement rather than on every draft. That also keeps the regenerate loop
   * affordable, which matters more than a small taste edge on a first attempt.
   */
  model: "mid" | "strong" = "mid",
): Promise<BuiltPage> => {
  const blueprint = context.blueprint?.sections ?? [];

  // Three decisions, kept apart. The bands decide what exists and in what order. The blueprint
  // decides how a band is treated, found by the section type the band was classified as. The brief
  // decides what it says. A band that classified to nothing still gets built, with a plain treatment.
  const sections =
    bands && bands.length > 0
      ? bands.map((band, index) => {
          const treatment =
            (band.sectionType ? blueprint.find((s) => s.sectionType === band.sectionType) : undefined) ??
            blueprint[Math.min(index, Math.max(0, blueprint.length - 1))];
          return {
            order: index + 1,
            sectionType: band.sectionType ?? "a part of the page",
            copyGoal: treatment?.copyGoal ?? "Say what this part of the page is for, plainly.",
            requiredContent: treatment?.requiredContent ?? "Only what the client has supplied.",
            seoNotes:
              treatment?.seoNotes ??
              "Real text in the HTML, with a heading that fits the order of the page.",
            patternOptions: treatment?.patternOptions ?? [],
            band,
          };
        })
      : blueprint.map((s) => ({ ...s, band: null as BandPlan | null }));

  if (sections.length === 0) throw new Error("nothing to build: no bands and no blueprint");

  const brief = staticBrief(context, option, facts);
  const htmlParts: string[] = [];
  const cssParts: string[] = [BASE_CSS];
  const written: string[] = [];

  for (const section of sections) {
    // The budget is checked between sections, so a page that runs long stops with most of itself built
    // rather than spending the whole daily cap on one option.
    if (ctx.budget.spentUsd() >= ctx.budget.maxUsd)
      throw new Error(
        `stopped after ${written.length} of ${sections.length} sections: today's design budget is used up`,
      );

    const patternId =
      patterns.find((p) => p.sectionType === section.sectionType)?.patternId ??
      section.patternOptions[0] ??
      "";
    const band = section.band;
    const res = await ctx.llm[model].complete(
      {
        system: brief,
        prompt: sectionAsk(
          section,
          context.patterns.find((p) => p.id === patternId),
          written,
          band
            ? {
                name: band.name,
                instruction: briefInstruction(band),
                currentText: band.current?.text ?? null,
              }
            : undefined,
        ),
        maxTokens: 5000,
        // The brief is identical for every section, so it is paid for once and read back cheaply.
        cacheSystem: true,
      },
      ctx.signal,
    );
    const built = parseBuilt(res.text);
    htmlParts.push(built.html);
    cssParts.push(built.css);
    written.push(band?.name ?? section.sectionType);
  }

  return { html: htmlParts.join("\n"), css: cssParts.join("\n") };
};
