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

/** A change of ours that is published on the site, and the addresses it actually put pages at. */
export interface LivePublication {
  recommendationId: string;
  /** The addresses the published files are served at, worked out from the files themselves. */
  paths: string[];
}

/** Everything the pill for one page is worked out from. */
export interface PageStageInput {
  /** The page's own address, so a design published somewhere else is not read as this page. */
  path: string;
  /** How many sections the crawler found on this page. */
  sectionCount: number;
  /** The brief for this page, when one has been started. */
  brief: BriefRow | null;
  /** The design options built for this page. */
  recommendations: RecommendationRowForStage[];
  /** The changes of ours that are published on the site now. */
  livePublications: readonly LivePublication[];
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
  /** Short enough to read in a row of tabs. */
  label: string;
  /** The page's whole title, kept so hovering a shortened tab still shows all of it. */
  fullTitle: string;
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
 * Read from the top down: live beats a published preview, a published preview beats building,
 * building beats options, options beat a half finished brief, and a page nobody has touched is not
 * started.
 *
 * A page only counts as live when a published change actually put a design at that page's own
 * address. A design published beside the page, at an address of its own for the client to look at,
 * leaves the page they have today untouched, so the pill says the preview is up and nothing else.
 */
export function pageStage(input: PageStageInput): PageStage {
  const sectionCount = Math.max(0, input.sectionCount);
  const sectionsDone = Math.min(sectionCount, countAnsweredSections(input.brief?.answers));
  const base = { sectionsDone, sectionCount };

  const wanted = tidyPath(input.path);
  const replacedThisPage = new Set(
    input.livePublications
      .filter((pub) => pub.paths.some((path) => tidyPath(path) === wanted))
      .map((pub) => pub.recommendationId),
  );
  const built = input.recommendations.filter((r) => r.status === "built");
  if (built.some((r) => replacedThisPage.has(r.id))) return { ...base, stage: "live" };

  // Published, but at an address of its own rather than over the page. The client can go and look
  // at it; the page they have today is untouched, and that is a different thing from still building.
  const publishedSomewhere = new Set(
    input.livePublications.filter((pub) => pub.paths.length > 0).map((pub) => pub.recommendationId),
  );
  if (built.some((r) => publishedSomewhere.has(r.id))) return { ...base, stage: "preview_published" };

  if (built.length || input.recommendations.some((r) => r.status === "picked")) {
    return { ...base, stage: "picked_building" };
  }

  if (input.recommendations.some((r) => r.status === "shown")) return { ...base, stage: "options_ready" };

  if (input.brief) return { ...base, stage: "brief_in_progress" };

  return { ...base, stage: "not_started" };
}

/** One form of an address, so a trailing slash never makes two names for the same page. */
function tidyPath(path: string): string {
  const trimmed = path.trim();
  if (trimmed.length < 2) return HOME_PATH;
  return trimmed.replace(/\/+$/, "") || HOME_PATH;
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
    case "preview_published":
      return "Preview published, not live yet";
    case "live":
      return "Live";
  }
}

/** Longer than this and a row of tabs becomes a wall of words, so the address is used instead. */
const MAX_LABEL = 24;

/** Everything a site puts between the useful part of a title and the name of the business. */
const TITLE_SEPARATORS = /[|\u2013\u2014-]/;

/**
 * The tab's name, short enough to read at a glance.
 *
 * A title is usually written for search engines, so the useful words sit in front of the first
 * separator and the rest is the business name and the town. Take the front of it, and when that is
 * still too long to sit in a tab, or there is no title at all, use the page's own address instead.
 * Nothing here knows what any of these pages are called.
 */
export function tabLabel(row: { title: string | null; path: string }): string {
  const head = (row.title ?? "").split(TITLE_SEPARATORS)[0]?.trim() ?? "";
  if (head && head.length <= MAX_LABEL) return head;
  return pathLabel(row.path);
}

/** The address turned into words, so /custom-furniture reads as a person would say it. */
export function pathLabel(path: string): string {
  const last = tidyPath(path).split("/").filter(Boolean).pop();
  if (!last) return "Home";
  const words = decodeURIComponent(last)
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Home";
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
    return tidyPath(new URL(url).pathname);
  } catch {
    return url.startsWith("/") ? tidyPath(url) : null;
  }
}

/** Directory names a build puts in front of the address a file is actually served at. */
const WEB_ROOTS: Record<string, true> = {
  public: true,
  static: true,
  dist: true,
  out: true,
  build: true,
  www: true,
};

/**
 * The changes of ours that are published on the site, each with the addresses it put a page at.
 *
 * The address matters. Publishing a design beside the page, at an address of its own, is not the
 * same as replacing the page, and the pill must not claim it is.
 */
export function livePublications(fixes: { payload: unknown }[]): LivePublication[] {
  const out: LivePublication[] = [];
  for (const fix of fixes) {
    const payload = fix.payload;
    if (!payload || typeof payload !== "object") continue;
    const record = payload as Record<string, unknown>;
    const id = record.recommendation_id;
    if (typeof id !== "string") continue;
    const files = Array.isArray(record.files) ? record.files : [];
    out.push({
      recommendationId: id,
      paths: files.filter((f): f is string => typeof f === "string").map(servedPath),
    });
  }
  return out;
}

/**
 * The address a published file is served at: the folder the build publishes from is dropped, the
 * file extension goes, and an index file stands for the folder it sits in.
 */
export function servedPath(file: string): string {
  const parts = file.split("/").filter(Boolean);
  if (parts.length && WEB_ROOTS[parts[0]!.toLowerCase()]) parts.shift();
  const last = parts.pop() ?? "";
  const name = last.replace(/\.[a-z0-9]+$/i, "");
  if (name && name.toLowerCase() !== "index") parts.push(name);
  return tidyPath(`/${parts.join("/")}`);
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
  const live = livePublications((fixRows ?? []) as { payload: unknown }[]);

  const tabs = pages.map((page) => {
    const stage = pageStage({
      path: page.path,
      sectionCount: page.sections.length,
      brief: briefs.get(page.path) ?? null,
      recommendations: recs.get(page.path) ?? [],
      livePublications: live,
    });
    return {
      ...stage,
      path: page.path,
      label: tabLabel(page),
      fullTitle: page.title?.trim() || page.path,
      statusText: stageText(stage),
    };
  });

  return { pages, tabs };
}
