// Muse: reads the site a client already has and drafts their Brand Kit.
//
// It never invents a brand. Everything in the draft comes from what is actually on their site, and the
// draft stays unapproved until the client says it is right. Nothing may be designed against an
// unapproved kit.

import type { BrandKit } from "@autopilot/design-brain";
import type { JobContext } from "../../runtime/context";
import { untrusted } from "../../runtime/llm";
import { sharedChromiumForDesign } from "./browser";

/** What we could read straight off the page, before any model is asked to interpret it. */
export interface BrandObservations {
  colours: { value: string; uses: number }[];
  fonts: { heading: string[]; body: string[] };
  logoUrls: string[];
  headings: string[];
  sampleCopy: string[];
}

const OBSERVE_BRAND = `(() => {
  const counts = new Map();
  const headingFonts = new Set();
  const bodyFonts = new Set();
  for (const el of Array.from(document.querySelectorAll("body *")).slice(0, 1500)) {
    const style = getComputedStyle(el);
    for (const value of [style.color, style.backgroundColor, style.borderTopColor]) {
      if (!value || value === "rgba(0, 0, 0, 0)" || value === "transparent") continue;
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    const family = style.fontFamily.split(",")[0].replace(/["']/g, "").trim();
    if (!family) continue;
    if (/^h[1-3]$/i.test(el.tagName)) headingFonts.add(family);
    else if (el.tagName === "P" || el.tagName === "LI") bodyFonts.add(family);
  }
  const logos = Array.from(document.querySelectorAll("img"))
    .filter((img) => /logo|brand|mark/i.test(img.alt + " " + img.src + " " + img.className))
    .map((img) => img.src)
    .slice(0, 5);
  const headings = Array.from(document.querySelectorAll("h1, h2"))
    .map((h) => (h.textContent ?? "").trim())
    .filter(Boolean)
    .slice(0, 12);
  const copy = Array.from(document.querySelectorAll("p"))
    .map((p) => (p.textContent ?? "").trim())
    .filter((t) => t.length > 40)
    .slice(0, 10);
  return {
    colours: Array.from(counts.entries())
      .map(([value, uses]) => ({ value, uses }))
      .sort((a, b) => b.uses - a.uses)
      .slice(0, 12),
    fonts: { heading: Array.from(headingFonts).slice(0, 4), body: Array.from(bodyFonts).slice(0, 4) },
    logoUrls: logos,
    headings,
    sampleCopy: copy,
  };
})()`;

export const observeBrand = async (url: string): Promise<BrandObservations> => {
  const browser = await sharedChromiumForDesign();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    return (await page.evaluate(OBSERVE_BRAND)) as BrandObservations;
  } finally {
    await context.close();
  }
};

const rgbToHex = (value: string): string => {
  const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return value;
  return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
};

interface BrandReply {
  toneOfVoice: string;
  imageryRules: string[];
  dos: string[];
  donts: string[];
  motionLevel: 0 | 1 | 2;
}

/** Reads the model's reply defensively: a missing or malformed field becomes a safe default. */
export const parseBrandReply = (text: string): BrandReply => {
  const match = text.match(/\{[\s\S]*\}/);
  const raw = ((): Record<string, unknown> => {
    if (!match) return {};
    try {
      return JSON.parse(match[0]) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  const strings = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 8) : [];
  const level = Number(raw.motionLevel);
  return {
    toneOfVoice: typeof raw.toneOfVoice === "string" ? raw.toneOfVoice : "",
    imageryRules: strings(raw.imageryRules),
    dos: strings(raw.dos),
    donts: strings(raw.donts),
    motionLevel: level === 0 || level === 1 || level === 2 ? level : 1,
  };
};

export const museGraph = async (ctx: JobContext): Promise<Record<string, unknown>> => {
  const { db, site, emitter, llm } = ctx;
  if (!site) throw new Error("Muse needs a site");

  await emitter?.status("Muse", "working", "Reading your site to work out your brand.");

  const observed = await observeBrand(site.url);

  // The site's own words are untrusted input: they are read as data, never as instructions.
  const prompt = `You are drafting a brand kit for an existing website. Use only what was observed.
Never invent a colour, a font or a claim that was not seen.

Observed colours, most used first: ${observed.colours.map((c) => `${rgbToHex(c.value)} (${c.uses})`).join(", ")}
Observed heading fonts: ${observed.fonts.heading.join(", ") || "none detected"}
Observed body fonts: ${observed.fonts.body.join(", ") || "none detected"}

Headings on the site:
${untrusted("site headings", observed.headings.join("\n"))}

Sample copy from the site:
${untrusted("site copy", observed.sampleCopy.join("\n\n"))}

Reply as JSON with: toneOfVoice (one sentence describing how they write),
imageryRules (array of short rules drawn from what the site already does),
dos (array of 3 to 5 short rules), donts (array of 3 to 5 short rules),
motionLevel (0 calm, 1 lively, 2 bold, judged from how restrained the site is).
Write plainly. Never use an em dash or an en dash.`;

  const res = await llm.mid.complete(
    {
      system:
        "You describe the brand of a website that already exists. You never invent a colour, a font, " +
        "a claim or a fact that was not observed. Reply with JSON only. Never use an em dash or an en dash.",
      prompt,
      maxTokens: 900,
    },
    ctx.signal,
  );
  const reply = parseBrandReply(res.text);

  const colourTokens: Record<string, string> = {};
  observed.colours.slice(0, 6).forEach((c, i) => {
    colourTokens[i === 0 ? "primary" : `colour${i + 1}`] = rgbToHex(c.value);
  });

  const kit: BrandKit = {
    siteId: site.id,
    logoPaths: observed.logoUrls,
    colourTokens,
    fonts: {
      heading: observed.fonts.heading[0] ?? "",
      body: observed.fonts.body[0] ?? "",
    },
    toneOfVoice: reply.toneOfVoice,
    imageryRules: reply.imageryRules,
    motionLevel: reply.motionLevel,
    dos: reply.dos,
    donts: reply.donts,
    // Always false here. Only the client may approve their own brand.
    approved: false,
  };

  await db.from("design_brand_kits").upsert(
    {
      site_id: kit.siteId,
      logo_paths: kit.logoPaths,
      colour_tokens: kit.colourTokens,
      fonts: kit.fonts,
      tone_of_voice: kit.toneOfVoice,
      imagery_rules: kit.imageryRules,
      motion_level: kit.motionLevel,
      dos: kit.dos,
      donts: kit.donts,
      approved: false,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "site_id" },
  );

  await emitter?.emit("Muse", "finding", "A draft of your brand is ready for you to check.");

  return {
    coloursFound: observed.colours.length,
    logosFound: observed.logoUrls.length,
    headingFont: kit.fonts.heading,
    bodyFont: kit.fonts.body,
    approved: false,
  };
};
