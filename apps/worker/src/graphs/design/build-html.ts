// Turning a blueprint into a real page.
//
// The model writes the markup, but it is never trusted with the rules. The brand kit, the banned
// giveaways, the required sections and the text that has to stay readable are all assembled here and
// given as a contract. Whatever comes back is then checked by the Critic and the Guard, so a model that
// ignores the contract simply fails rather than reaching a client.

import type { DesignContextResult } from "@autopilot/design-brain";
import type { JobContext } from "../../runtime/context";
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
export const composerPrompt = (
  context: DesignContextResult,
  option: OptionLabel,
  patterns: { sectionType: string; patternId: string }[],
  facts: PageFacts,
): string => {
  const direction = context.directions[0]?.direction;
  const kit = context.brandKit;
  const blueprint = context.blueprint;

  const sectionLines = (blueprint?.sections ?? [])
    .map((s) => {
      const chosen = patterns.find((p) => p.sectionType === s.sectionType)?.patternId ?? "none";
      return `${s.order}. ${s.sectionType} (pattern: ${chosen})
   Goal: ${s.copyGoal}
   Needs: ${s.requiredContent}
   Must stay readable: ${s.seoNotes}`;
    })
    .join("\n");

  const colours = kit
    ? Object.entries(kit.colourTokens)
        .map(([name, value]) => `${name}: ${value}`)
        .join(", ")
    : "none recorded, so use neutrals only";

  return `Redesign one page of a real website. Return JSON with two keys only: "html" and "css".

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
Heading font: ${kit?.fonts.heading || "not recorded, use a serif"}
Body font: ${kit?.fonts.body || "not recorded, use a plain sans"}
Tone: ${kit?.toneOfVoice || "plain and direct"}
Do: ${kit?.dos.join("; ") || "none recorded"}
Do not: ${kit?.donts.join("; ") || "none recorded"}

THE PAGE, IN THIS ORDER
${sectionLines || "No blueprint found. Build a sensible page for this industry."}

THE REAL CONTENT YOU MUST USE
These are the real words and pictures from the existing page. Reuse them. You may reorder them and
shorten them. You may NOT invent a fact, a number, a price, an award, a testimonial or a client name.
If a section needs content that does not exist, leave a plainly worded placeholder saying what the
business needs to supply.

Page title: ${facts.pageTitle}
Headings:
${untrusted("existing page headings", facts.headings.join("\n"), 3000)}
Paragraphs:
${untrusted("existing page copy", facts.paragraphs.join("\n\n"), 8000)}
Images (use these exact src values):
${facts.images.map((i) => `${i.src} (alt: ${i.alt})`).join("\n").slice(0, 2000)}
Links (use these exact href values):
${facts.links.map((l) => `${l.href} (${l.text})`).join("\n").slice(0, 2000)}

RULES THAT DECIDE WHETHER THIS IS ACCEPTED
1. Exactly one h1, as real text in the HTML.
2. Every image has real alt text. Use width and height so the page does not jump while loading.
3. All key text is real HTML text. Never inside canvas, an image or a background.
4. Only the brand colours above, plus white, black and true greys.
5. Only the two brand fonts above, plus a generic fallback.
6. Include a prefers-reduced-motion block that switches off every animation and transition.
7. Work at 390, 768 and 1440 pixels wide. Nothing may overflow sideways.
8. Self contained: one <style> worth of CSS in the "css" key, no external stylesheets, no script tags,
   no web font imports beyond a standard system fallback stack.

NEVER DO THESE, THEY ARE AUTOMATICALLY REJECTED
${(direction?.bannedTells ?? []).map((t) => `- ${t}`).join("\n")}

Write in plain English for a business owner. Never use an em dash or an en dash.
Return the JSON object only, with no commentary around it.`;
};

export interface BuiltPage {
  html: string;
  css: string;
}

/** Reads the model's reply. A reply that is not usable raises, so the option is rejected, not shown. */
export const parseBuilt = (text: string): BuiltPage => {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("the model did not return a page");
  const raw = JSON.parse(match[0]) as { html?: unknown; css?: unknown };
  const html = typeof raw.html === "string" ? raw.html : "";
  const css = typeof raw.css === "string" ? raw.css : "";
  if (!html.trim()) throw new Error("the model returned no markup");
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

/** Asks the model for one option and returns the markup and the stylesheet. */
export const buildOptionHtml = async (
  ctx: JobContext,
  context: DesignContextResult,
  option: OptionLabel,
  patterns: { sectionType: string; patternId: string }[],
  facts: PageFacts,
): Promise<BuiltPage> => {
  const res = await ctx.llm.strong.complete(
    {
      system:
        "You are a senior design engineer. You rebuild real pages for real businesses. You never invent " +
        "facts about a business. You never use an em dash or an en dash. You return JSON only.",
      prompt: composerPrompt(context, option, patterns, facts),
      maxTokens: 8000,
    },
    ctx.signal,
  );
  return parseBuilt(res.text);
};
