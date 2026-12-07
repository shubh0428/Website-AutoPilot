// Reads the versioned seed files and puts them into the database. Safe to run again: every row is
// matched on its id and updated, so editing a seed file and rerunning is the way to change the Brain
// until the admin screen exists.

import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  DesignDirection,
  Industry,
  PageBlueprint,
  PageType,
  Pattern,
  SectionType,
} from "./types.js";
import { isAllowedLicence } from "./types.js";

const dataDir = join(dirname(fileURLToPath(import.meta.url)), "..", "data");

const readJson = async <T>(file: string): Promise<T> =>
  JSON.parse(await readFile(join(dataDir, file), "utf8")) as T;

export interface SeedData {
  industries: Industry[];
  pageTypes: PageType[];
  sectionTypes: SectionType[];
  directions: DesignDirection[];
  patterns: Pattern[];
  blueprints: PageBlueprint[];
}

export const loadSeed = async (): Promise<SeedData> => ({
  industries: await readJson<Industry[]>("industries.json"),
  pageTypes: await readJson<PageType[]>("page-types.json"),
  sectionTypes: await readJson<SectionType[]>("section-types.json"),
  directions: await readJson<DesignDirection[]>("design-directions.json"),
  patterns: await readJson<Pattern[]>("patterns.json"),
  blueprints: await readJson<PageBlueprint[]>("page-blueprints.json"),
});

/**
 * Checks the seed makes sense before any of it reaches the database. Returns the problems found, so the
 * caller can refuse to seed rather than writing something broken.
 */
export const validateSeed = (seed: SeedData): string[] => {
  const problems: string[] = [];
  const sectionIds = new Set(seed.sectionTypes.map((s) => s.id));
  const industryIds = new Set(seed.industries.map((i) => i.id));
  const directionIds = new Set(seed.directions.map((d) => d.id));
  const pageTypeIds = new Set(seed.pageTypes.map((p) => p.id));
  const patternIds = new Set(seed.patterns.map((p) => p.id));

  for (const p of seed.patterns) {
    if (!sectionIds.has(p.sectionType)) problems.push(`pattern ${p.id}: unknown section ${p.sectionType}`);
    if (p.licence !== "inspiration-only" && !isAllowedLicence(p.licence))
      problems.push(`pattern ${p.id}: licence ${p.licence} is not on the allowlist`);
    if (p.licence === "inspiration-only" && p.installMethod !== "our_own")
      problems.push(`pattern ${p.id}: inspiration may never be installed, it must be rebuilt as our own`);
    if (p.status === "parked" && !p.statusReason)
      problems.push(`pattern ${p.id}: parked without a reason`);
    for (const key of Object.keys(p.industryFit))
      if (!industryIds.has(key)) problems.push(`pattern ${p.id}: unknown industry ${key} in fit scores`);
  }

  for (const i of seed.industries)
    for (const d of i.bestDirections)
      if (!directionIds.has(d)) problems.push(`industry ${i.id}: unknown direction ${d}`);

  for (const b of seed.blueprints) {
    if (!industryIds.has(b.industryId)) problems.push(`blueprint ${b.id}: unknown industry`);
    if (!directionIds.has(b.directionId)) problems.push(`blueprint ${b.id}: unknown direction`);
    if (!pageTypeIds.has(b.pageType)) problems.push(`blueprint ${b.id}: unknown page type`);
    if (b.sections.length === 0) problems.push(`blueprint ${b.id}: has no sections`);
    for (const s of b.sections) {
      if (!sectionIds.has(s.sectionType))
        problems.push(`blueprint ${b.id}: unknown section ${s.sectionType}`);
      for (const opt of s.patternOptions)
        if (!patternIds.has(opt)) problems.push(`blueprint ${b.id}: unknown pattern ${opt}`);
    }
  }

  return problems;
};

export interface SeedCounts {
  industries: number;
  pageTypes: number;
  sectionTypes: number;
  directions: number;
  patterns: number;
  blueprints: number;
}

/** Writes the seed. Order matters, because patterns and blueprints point at the other tables. */
export const seedDesignBrain = async (db: SupabaseClient, seed: SeedData): Promise<SeedCounts> => {
  const problems = validateSeed(seed);
  if (problems.length > 0)
    throw new Error(`the design brain seed is not valid, refusing to write it:\n${problems.join("\n")}`);

  const put = async (table: string, rows: readonly object[]) => {
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await db.from(table).upsert(rows.slice(i, i + 200), { onConflict: "id" });
      if (error) throw new Error(`${table}: ${error.message}`);
    }
    return rows.length;
  };

  return {
    pageTypes: await put("design_page_types", seed.pageTypes),
    sectionTypes: await put(
      "design_section_types",
      seed.sectionTypes.map((s) => ({
        id: s.id,
        name: s.name,
        purpose: s.purpose,
        carries_key_text: s.carriesKeyText,
      })),
    ),
    industries: await put(
      "design_industries",
      seed.industries.map((i) => ({
        id: i.id,
        name: i.name,
        sub_industries: i.subIndustries,
        audience: i.audience,
        buying_trigger: i.buyingTrigger,
        trust_signals: i.trustSignals,
        best_directions: i.bestDirections,
      })),
    ),
    directions: await put(
      "design_directions",
      seed.directions.map((d) => ({
        id: d.id,
        name: d.name,
        summary: d.summary,
        type_pairing: d.typePairing,
        colour_approach: d.colourApproach,
        spacing_density: d.spacingDensity,
        image_treatment: d.imageTreatment,
        dial_variance: d.dials.variance,
        dial_motion: d.dials.motion,
        dial_density: d.dials.density,
        allowed_pattern_families: d.allowedPatternFamilies,
        banned_tells: d.bannedTells,
      })),
    ),
    patterns: await put(
      "design_patterns",
      seed.patterns.map((p) => ({
        id: p.id,
        name: p.name,
        section_type: p.sectionType,
        description: p.description,
        source: p.source,
        licence: p.licence,
        pinned_version: p.pinnedVersion,
        install_method: p.installMethod,
        dependencies: p.dependencies,
        weight_kb: p.weightKb,
        motion_level: p.motionLevel,
        mood_tags: p.moodTags,
        industry_fit: p.industryFit,
        reduced_motion_fallback: p.reducedMotionFallback,
        mobile_behaviour: p.mobileBehaviour,
        preview_image: p.previewImage,
        test_lab: p.testLab,
        status: p.status,
        status_reason: p.statusReason,
        inspiration: p.inspiration,
      })),
    ),
    blueprints: await put(
      "design_page_blueprints",
      seed.blueprints.map((b) => ({
        id: b.id,
        industry_id: b.industryId,
        page_type: b.pageType,
        direction_id: b.directionId,
        sections: b.sections,
        status: b.status,
      })),
    ),
  };
};
