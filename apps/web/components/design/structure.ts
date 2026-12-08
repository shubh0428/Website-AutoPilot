// What the site is made of, read back for the Design tab's page tabs.
//
// Nothing in this file names a page, a section or a kind of business. Every tab, its label and its
// status come from the rows the crawler wrote, so the same code produces different tabs for a
// florist and for a law firm.
//
// The stage rules are a plain function with no database in them, so they can be unit tested. The
// loader below takes a Supabase client as an argument rather than making one, so this file stays
// readable in a test as well as on the server.

import type { PageDesignStage, PageSection, PageStructure } from "@autopilot/core";
import type { SupabaseClient } from "@supabase/supabase-js";

/** A row of site_structure, as it comes back from the database. */
export interface StructureRow {
  url: string;
  path: string;
  title: string | null;
  page_type: string | null;
  nav_order: number | null;
  sections: unknown;
  crawled_at: string;
}

/** A row of design_briefs, cut down to what the pill needs. */
export interface BriefRow {
  path: string;
  answers: unknown;
  status: string;
}

/** A row of design_recommendations, cut down to what the pill needs. */
export interface RecommendationRowForStage {
  id: string;
  page_type: string | null;
  page_url: string | null;
  status: string;
}

/** Everything the pill for one page is worked out from. */
export interface PageStageInput {
  /** How many sections the crawler found on this page. */
  sectionCount: number;
  /** The brief for this page, when one has been started. */
  brief: BriefRow | null;
  /** The design options built for this page. */
  recommendations: RecommendationRowForStage[];
  /** The ids of options whose change is live on the site now. */
  liveRecommendationIds: readonly string[];
}

export interface PageStage {
  stage: PageDesignStage;
  /** How many sections have an answer, including the ones left as they are. */
  sectionsDone: number;
  sectionCount: number;
}

/** One tab: a label, a link target and a pill, all read off the site. */
export interface PageTabView extends PageStage {
  path: string;
  label: string;
  /** The pill's words. A screen reader gets the same sentence a sighted reader does. */
  statusText: string;
}

export interface DesignStructureData {
  pages: PageStructure[];
  tabs: PageTabView[];
}

const STRUCTURE_COLUMNS = "url, path, title, page_type, nav_order, sections, crawled_at";

/** The home page leads, because that is the page people look at first. */
const HOME_PATH = "/";

/** A page whose navigation position was never worked out sorts after the ones that have one. */
const NO_NAV_ORDER = 999;

/**
 * Where a page has got to, in one place.
 *
 * Read from the top down: live beats building, building beats options, options beat a half finished
 * brief, and a page nobody has touched is not started.
 */
export function pageStage(input: PageStageInput): PageStage {
  const sectionCount = Math.max(0, input.sectionCount);
  const sectionsDone = Math.min(sectionCount, countAnsweredSections(input.brief?.answers));
  const base = { sectionsDone, sectionCount };

  const live = new Set(input.liveRecommendationIds);
  const built = input.recommendations.filter((r) => r.status === "built");
  if (built.some((r) => live.has(r.id))) return { ...base, stage: "live" };

  if (built.length || input.recommendations.some((r) => r.status === "picked")) {
    return { ...base, stage: "picked_building" };
  }

  if (input.recommendations.some((r) => r.status === "shown")) return { ...base, stage: "options_ready" };

  if (input.brief) return { ...base, stage: "brief_in_progress" };

  return { ...base, stage: "not_started" };
}

/**
 * How many sections the client has dealt with. A section they chose to leave exactly as it is counts
 * as done, because they have made a decision about it.
 */
export function countAnsweredSections(answers: unknown): number {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return 0;
  let done = 0;
  for (const value of Object.values(answers as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const answer = value as Record<string, unknown>;
    if (answer.skipped === true) {
      done++;
      continue;
    }
    const hasCopy = Boolean(answer.copy);
    const hasMotion = typeof answer.motion === "string" && answer.motion.length > 0;
    const hasImages = Array.isArray(answer.images) && answer.images.length > 0;
    if (hasCopy || hasMotion || hasImages) done++;
  }
  return done;
}

/** The pill's words, which are also what a screen reader reads out. Colour never carries the state. */
export function stageText(stage: PageStage): string {
  switch (stage.stage) {
    case "not_started":
      return "Not started";
    case "brief_in_progress":
      return stage.sectionCount
        ? `Brief in progress, ${stage.sectionsDone} of ${stage.sectionCount} sections done`
        : "Brief in progress";
    case "options_ready":
      return "Options ready";
    case "picked_building":
      return "Picked and building";
    case "live":
      return "Live";
  }
}

/** The tab's name, taken from the page's own title, or its address when it has no title. */
export function tabLabel(row: { title: string | null; path: string }): string {
  const title = row.title?.trim();
  return title || row.path;
}

/** Site navigation order, with the home page first whatever order the crawler wrote it in. */
export function sortStructureRows<T extends { path: string; nav_order: number | null }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.path === HOME_PATH) return b.path === HOME_PATH ? 0 : -1;
    if (b.path === HOME_PATH) return 1;
    const order = (a.nav_order ?? NO_NAV_ORDER) - (b.nav_order ?? NO_NAV_ORDER);
    return order !== 0 ? order : a.path.localeCompare(b.path);
  });
}

/** The jsonb column turned into the shape the rest of the tab works with. */
export function toPageStructure(row: StructureRow): PageStructure {
  return {
    url: row.url,
    path: row.path,
    title: row.title,
    pageType: row.page_type,
    navOrder: row.nav_order ?? NO_NAV_ORDER,
    sections: parseSections(row.sections),
    crawledAt: row.crawled_at,
  };
}

function parseSections(value: unknown): PageSection[] {
  if (!Array.isArray(value)) return [];
  return (value as Record<string, unknown>[])
    .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
    .map((s, i) => ({
      key: typeof s.key === "string" ? s.key : `section-${i}`,
      name: typeof s.name === "string" ? s.name : "",
      namedFrom: isNamedFrom(s.namedFrom) ? s.namedFrom : "position",
      selector: typeof s.selector === "string" ? s.selector : "",
      order: typeof s.order === "number" ? s.order : i,
      text: typeof s.text === "string" ? s.text : "",
      headings: Array.isArray(s.headings) ? s.headings.filter((h): h is string => typeof h === "string") : [],
      images: parseImages(s.images),
      hasMotion: s.hasMotion === true,
      imageSlots: typeof s.imageSlots === "number" ? s.imageSlots : parseImages(s.images).length,
    }))
    .sort((a, b) => a.order - b.order);
}

const NAMED_FROM = ["heading", "label", "shape", "position"] as const;

function isNamedFrom(value: unknown): value is PageSection["namedFrom"] {
  return typeof value === "string" && (NAMED_FROM as readonly string[]).includes(value);
}

function parseImages(value: unknown): PageSection["images"] {
  if (!Array.isArray(value)) return [];
  return (value as Record<string, unknown>[])
    .filter((img): img is Record<string, unknown> => Boolean(img) && typeof img === "object")
    .map((img) => ({
      src: typeof img.src === "string" ? img.src : "",
      alt: typeof img.alt === "string" ? img.alt : "",
      width: typeof img.width === "number" ? img.width : null,
      height: typeof img.height === "number" ? img.height : null,
      bytes: typeof img.bytes === "number" ? img.bytes : null,
    }))
    .filter((img) => img.src);
}

/**
 * Which options belong to which page. A design is matched on the address it was built for, and on
 * the page type only when there is no address to go by.
 */
export function recommendationsByPath(
  pages: { path: string; pageType: string | null }[],
  recommendations: RecommendationRowForStage[],
): Map<string, RecommendationRowForStage[]> {
  const byPath = new Map<string, RecommendationRowForStage[]>(pages.map((p) => [p.path, []]));
  const knownPaths = new Set(pages.map((p) => p.path));

  for (const rec of recommendations) {
    const recPath = pathOf(rec.page_url);
    const target =
      recPath && knownPaths.has(recPath)
        ? recPath
        : (pages.find((p) => rec.page_type && p.pageType === rec.page_type)?.path ?? null);
    if (target) byPath.get(target)?.push(rec);
  }
  return byPath;
}

/** The path part of an address, when it is an address we can read. */
export function pathOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const path = new URL(url).pathname;
    return path.length > 1 ? path.replace(/\/+$/, "") || HOME_PATH : HOME_PATH;
  } catch {
    return url.startsWith("/") ? url : null;
  }
}

/** The option ids whose change is live on the site now, read off the changes we published. */
export function liveRecommendationIds(fixes: { payload: unknown }[]): string[] {
  const ids: string[] = [];
  for (const fix of fixes) {
    const payload = fix.payload;
    if (!payload || typeof payload !== "object") continue;
    const id = (payload as Record<string, unknown>).recommendation_id;
    if (typeof id === "string") ids.push(id);
  }
  return ids;
}

/**
 * Everything the tab strip needs, for one site. Every query filters by site_id and runs as the
 * signed in member, so a client only ever sees their own site.
 */
export async function loadSiteStructure(sb: SupabaseClient, siteId: string): Promise<DesignStructureData> {
  const [{ data: structureRows }, { data: briefRows }, { data: recRows }, { data: fixRows }] =
    await Promise.all([
      sb
        .from("site_structure")
        .select(STRUCTURE_COLUMNS)
        .eq("site_id", siteId)
        .order("nav_order", { ascending: true })
        .limit(60),
      sb.from("design_briefs").select("path, answers, status").eq("site_id", siteId).limit(60),
      sb
        .from("design_recommendations")
        .select("id, page_type, page_url, status")
        .eq("site_id", siteId)
        .order("created_at", { ascending: false })
        .limit(200),
      sb.from("fixes").select("payload").eq("site_id", siteId).eq("status", "live").limit(200),
    ]);

  const pages = sortStructureRows((structureRows ?? []) as StructureRow[]).map(toPageStructure);
  const briefs = new Map(((briefRows ?? []) as BriefRow[]).map((b) => [b.path, b]));
  const recs = recommendationsByPath(pages, (recRows ?? []) as RecommendationRowForStage[]);
  const live = liveRecommendationIds((fixRows ?? []) as { payload: unknown }[]);

  const tabs = pages.map((page) => {
    const stage = pageStage({
      sectionCount: page.sections.length,
      brief: briefs.get(page.path) ?? null,
      recommendations: recs.get(page.path) ?? [],
      liveRecommendationIds: live,
    });
    return { ...stage, path: page.path, label: tabLabel(page), statusText: stageText(stage) };
  });

  return { pages, tabs };
}
