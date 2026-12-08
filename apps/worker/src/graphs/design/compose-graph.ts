// The job that produces what a client actually looks at: three real options for one page, rendered,
// screenshotted and stored, with the ones that failed recorded so we know why they were not shown.

import type { AddedBand, PageStructure, SectionBrief } from "@autopilot/core";
import type { PageTypeId } from "@autopilot/design-brain";
import type { JobContext } from "../../runtime/context";
import { sharedChromiumForDesign } from "./browser";
import { buildOptionHtml, wrapPage, type PageFacts } from "./build-html";
import { composeOptions } from "./composer";
import { planBands, type SectionTypeRow } from "./plan";

const READ_FACTS = `(() => {
  const text = (el) => (el.textContent ?? "").trim();
  return {
    pageTitle: document.title,
    headings: Array.from(document.querySelectorAll("h1, h2, h3")).map(text).filter(Boolean).slice(0, 25),
    paragraphs: Array.from(document.querySelectorAll("p, li"))
      .map(text)
      .filter((t) => t.length > 30)
      .slice(0, 40),
    images: Array.from(document.querySelectorAll("img"))
      .map((i) => ({ src: i.src, alt: i.getAttribute("alt") ?? "" }))
      .filter((i) => i.src && !i.src.startsWith("data:"))
      .slice(0, 20),
    links: Array.from(document.querySelectorAll("a[href]"))
      .map((a) => ({ href: a.getAttribute("href") ?? "", text: text(a) }))
      .filter((l) => l.text && l.href && !l.href.startsWith("#"))
      .slice(0, 30),
  };
})()`;

/** Reads the real words and pictures off the page we are redesigning. Nothing is invented later. */
export const readPageFacts = async (url: string, businessName: string): Promise<PageFacts> => {
  const browser = await sharedChromiumForDesign();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const facts = (await page.evaluate(READ_FACTS)) as Omit<PageFacts, "businessName">;
    return { ...facts, businessName };
  } finally {
    await context.close();
  }
};

export const composeGraph = async (ctx: JobContext): Promise<Record<string, unknown>> => {
  const { db, site, emitter, msg, storage } = ctx;
  if (!site) throw new Error("Composer needs a site");

  const input = (msg.input ?? {}) as {
    pageType?: PageTypeId;
    path?: string;
    industryId?: string;
    /** The style the client chose before answering a single question. */
    directionId?: string;
    /** Draft with the strong model instead, so two models can be compared on the same page. */
    model?: "mid" | "strong";
  };
  const pageType = input.pageType ?? "home";
  const path = input.path ?? "/";
  const url = new URL(path, site.url).toString();

  await emitter?.status("Composer", "working", `Designing three versions of your ${pageType} page.`);

  const facts = await readPageFacts(url, site.name);

  // The style the client picked wins over the industry's default. Without this the brief's first
  // question, which is the one they answer before any other, would change nothing.
  const { data: brief } = await db
    .from("design_briefs")
    .select("direction_id, answers, band_order, added_bands")
    .eq("site_id", site.id)
    .eq("path", path)
    .maybeSingle();
  const directionId = input.directionId ?? (brief?.direction_id as string | undefined);

  // The three decisions come together here: the crawl for which bands exist, the Design Brain for how
  // each is treated, the brief for what each says.
  const { data: structure } = await db
    .from("site_structure")
    .select("url, path, title, page_type, nav_order, sections, crawled_at")
    .eq("site_id", site.id)
    .eq("path", path)
    .maybeSingle();
  const { data: typeRows } = await db.from("design_section_types").select("id, name, purpose");

  const bands =
    structure && brief
      ? planBands({
          page: {
            url: String(structure.url),
            path: String(structure.path),
            title: (structure.title as string | null) ?? null,
            pageType: (structure.page_type as string | null) ?? null,
            navOrder: Number(structure.nav_order ?? 999),
            sections: (structure.sections as PageStructure["sections"]) ?? [],
            crawledAt: String(structure.crawled_at),
          },
          types: (typeRows ?? []) as SectionTypeRow[],
          bandOrder: (brief.band_order as string[]) ?? [],
          addedBands: (brief.added_bands as AddedBand[]) ?? [],
          answers: (brief.answers as Record<string, SectionBrief>) ?? {},
        })
      : null;

  if (bands)
    await emitter?.status(
      "Composer",
      "working",
      `Building ${bands.length} parts of your ${pageType} page, in the order you set.`,
    );

  const result = await composeOptions(
    ctx,
    { pageType, pageUrl: url, industryId: input.industryId, directionId, bands },
    async (context, option, patterns, planned) => {
      const built = await buildOptionHtml(
        ctx,
        context,
        option,
        patterns,
        facts,
        planned,
        input.model ?? "mid",
      );
      return { html: wrapPage(built, facts.pageTitle), css: built.css };
    },
  );

  // Store the screenshots, then the row that points at them, so a row never names a missing picture.
  const stored: string[] = [];
  for (const option of result.options) {
    const base = `${site.id}/design/${pageType}/${option.label}-${Date.now()}`;
    const desktop = option.screenshotDesktop
      ? await storage.put("design", `${base}-desktop.png`, option.screenshotDesktop, "image/png")
      : null;
    const mobile = option.screenshotMobile
      ? await storage.put("design", `${base}-mobile.png`, option.screenshotMobile, "image/png")
      : null;
    // Stored with the charset so anything serving it directly gets it right. Our own route sets the
    // header it needs anyway, because Supabase answers text/plain for stored HTML on purpose.
    const preview = await storage.put(
      "design",
      `${base}.html`,
      option.html,
      "text/html; charset=utf-8",
    );

    const { error } = await db.from("design_recommendations").insert({
      site_id: site.id,
      run_id: ctx.runId,
      page_type: pageType,
      page_url: url,
      direction_id: option.directionId,
      blueprint_id: option.blueprintId,
      option_label: option.label,
      reason: option.reason,
      preview_path: preview,
      screenshot_desktop: desktop,
      screenshot_mobile: mobile,
      patterns_used: option.patternsUsed,
      critic_scores: { ...option.verdict.scores, overall: option.verdict.overall },
      ai_tells_found: option.verdict.tellsFound,
      guardrails: {
        costUsd: option.costUsd,
        sections: option.sectionCount,
        costPerSectionUsd: option.sectionCount
          ? Number((option.costUsd / option.sectionCount).toFixed(4))
          : 0,
      },
      status: "shown",
    });
    if (error) throw new Error(`could not save a design option: ${error.message}`);
    stored.push(option.label);
  }

  // Rejections are recorded too, with the page itself kept. A client never sees them, but a refusal
  // we cannot open is a refusal we can only guess about, and guessing cost two rebuilds.
  for (const reject of result.rejected) {
    const rejectedPath = reject.html
      ? await storage.put(
          "design",
          `${site.id}/design/${pageType}/rejected-${reject.label}-${Date.now()}.html`,
          reject.html,
          "text/html; charset=utf-8",
        )
      : null;
    const { error: rejectError } = await db.from("design_recommendations").insert({
      preview_path: rejectedPath,
      site_id: site.id,
      run_id: ctx.runId,
      page_type: pageType,
      page_url: url,
      direction_id: reject.directionId,
      option_label: reject.label,
      critic_scores: {},
      ai_tells_found: [],
      guardrails: { rejectedBecause: reject.reasons },
      status: "rejected_by_critic",
    });
    // A refusal we failed to record is a refusal nobody can learn from, so this is never ignored.
    if (rejectError) throw new Error(`could not record a refused design: ${rejectError.message}`);
  }

  if (stored.length > 0)
    await emitter?.emit(
      "Composer",
      "finding",
      `Your ${pageType} page has ${stored.length} new design${stored.length === 1 ? "" : "s"} ready to look at.`,
    );

  return {
    pageType,
    // The mapping that was used, so a wrong classification can be seen rather than puzzled over.
    bands: bands?.map((b) => ({
      order: b.order,
      name: b.name,
      treatedAs: b.sectionType,
      decidedBy: b.classifiedBy,
      briefed: Boolean(b.brief && !b.keepAsIs),
      keptAsIs: b.keepAsIs,
    })),
    model: ctx.llm[input.model ?? "mid"].model,
    costUsd: Number(ctx.meter.spent.toFixed(4)),
    shown: stored,
    rejected: result.rejected.map((r) => ({ option: r.label, reasons: r.reasons })),
  };
};
