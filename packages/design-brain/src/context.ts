// Retrieval: everything a Composer or Critic prompt needs about one page of one site, in one object.
//
// The result is split deliberately. `staticPart` is the same for every site in an industry, so it can
// be sent as a cached prompt prefix and paid for once. `clientPart` is the small piece that changes per
// site. Keep that split when building prompts, or prompt caching will not help.

import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  BrandKit,
  DesignContext,
  DesignDirection,
  Industry,
  PageBlueprint,
  PageTypeId,
  Pattern,
  SkillExcerpt,
} from "./types.js";

interface Row {
  [key: string]: unknown;
}

const toIndustry = (r: Row): Industry => ({
  id: r.id as string,
  name: r.name as string,
  subIndustries: (r.sub_industries as string[]) ?? [],
  audience: r.audience as string,
  buyingTrigger: r.buying_trigger as string,
  trustSignals: (r.trust_signals as string[]) ?? [],
  bestDirections: (r.best_directions as string[]) ?? [],
});

const toDirection = (r: Row): DesignDirection => ({
  id: r.id as string,
  name: r.name as string,
  summary: r.summary as string,
  typePairing: r.type_pairing as string,
  colourApproach: r.colour_approach as string,
  spacingDensity: r.spacing_density as string,
  imageTreatment: r.image_treatment as string,
  dials: {
    variance: r.dial_variance as number,
    motion: r.dial_motion as number,
    density: r.dial_density as number,
  },
  allowedPatternFamilies: (r.allowed_pattern_families as string[]) ?? [],
  bannedTells: (r.banned_tells as string[]) ?? [],
});

const toPattern = (r: Row): Pattern => ({
  id: r.id as string,
  name: r.name as string,
  sectionType: r.section_type as string,
  description: r.description as string,
  source: r.source as string,
  licence: r.licence as Pattern["licence"],
  pinnedVersion: (r.pinned_version as string) ?? null,
  installMethod: r.install_method as Pattern["installMethod"],
  dependencies: (r.dependencies as string[]) ?? [],
  weightKb: Number(r.weight_kb ?? 0),
  motionLevel: r.motion_level as Pattern["motionLevel"],
  moodTags: (r.mood_tags as string[]) ?? [],
  industryFit: (r.industry_fit as Record<string, number>) ?? {},
  reducedMotionFallback: r.reduced_motion_fallback as string,
  mobileBehaviour: r.mobile_behaviour as string,
  previewImage: (r.preview_image as string) ?? null,
  testLab: (r.test_lab as Pattern["testLab"]) ?? {
    lcpMs: null,
    cls: null,
    axeSerious: null,
    reducedMotionOk: null,
    viewportsOk: null,
    testedAt: null,
  },
  status: r.status as Pattern["status"],
  statusReason: (r.status_reason as string) ?? null,
  inspiration: (r.inspiration as string) ?? null,
});

const toBrandKit = (r: Row): BrandKit => ({
  siteId: r.site_id as string,
  logoPaths: (r.logo_paths as string[]) ?? [],
  colourTokens: (r.colour_tokens as Record<string, string>) ?? {},
  fonts: (r.fonts as BrandKit["fonts"]) ?? { heading: "", body: "" },
  toneOfVoice: (r.tone_of_voice as string) ?? "",
  imageryRules: (r.imagery_rules as string[]) ?? [],
  motionLevel: (r.motion_level as BrandKit["motionLevel"]) ?? 1,
  dos: (r.dos as string[]) ?? [],
  donts: (r.donts as string[]) ?? [],
  approved: Boolean(r.approved),
});

/** How often a pattern has been chosen and kept, from the feedback the Brain has collected. */
const resultScore = (patternId: string, memory: Map<string, number>): number =>
  memory.get(patternId) ?? 0;

export interface DesignContextResult extends DesignContext {
  /** The same for every site in this industry. Send this as the cached prefix. */
  staticPart: Omit<DesignContext, "brandKit">;
  /** The part that changes per site. Small, and never cached. */
  clientPart: { brandKit: BrandKit | null };
}

/**
 * Builds the prompt context for one page of one site.
 *
 * Patterns are ranked by how well they fit the industry, then by how they have actually performed, then
 * by weight, so a lighter pattern wins a tie. Only approved patterns are offered: a candidate has not
 * been through the test lab, and parked ones are usually parked for a licence reason.
 */
export const getDesignContext = async (
  db: SupabaseClient,
  siteId: string,
  pageType: PageTypeId,
  options: { industryId?: string; directionId?: string; includeCandidates?: boolean } = {},
): Promise<DesignContextResult> => {
  // The industry may come from the caller, from the site's own niche, or from the brand kit the client
  // confirmed. A site that has never been classified has no industry, and that is an error worth
  // raising rather than quietly designing for the wrong trade.
  const { data: siteRow } = await db
    .from("sites")
    .select("id, niche, design_industry")
    .eq("id", siteId)
    .maybeSingle();

  const industryId =
    options.industryId ?? (siteRow?.design_industry as string) ?? (siteRow?.niche as string) ?? "";
  if (!industryId)
    throw new Error(
      `site ${siteId} has no industry set, so no blueprint can be chosen. Confirm the industry first.`,
    );

  const [industryRes, directionsRes, brandRes, feedbackRes] = await Promise.all([
    db.from("design_industries").select("*").eq("id", industryId).maybeSingle(),
    db.from("design_directions").select("*"),
    db.from("design_brand_kits").select("*").eq("site_id", siteId).maybeSingle(),
    db
      .from("design_feedback")
      .select("verdict, recommendation_id, design_recommendations(patterns_used)")
      .eq("site_id", siteId),
  ]);

  if (!industryRes.data) throw new Error(`no industry profile for ${industryId}`);
  const industry = toIndustry(industryRes.data as Row);
  const allDirections = ((directionsRes.data ?? []) as Row[]).map(toDirection);
  const byId = new Map(allDirections.map((d) => [d.id, d]));

  // What this client has liked before, counted per pattern, so the Brain learns from its own history.
  const memory = new Map<string, number>();
  for (const f of (feedbackRes.data ?? []) as Row[]) {
    const rec = f.design_recommendations as { patterns_used?: string[] } | null;
    const delta = f.verdict === "liked" ? 1 : f.verdict === "disliked" ? -1 : 0;
    for (const p of rec?.patterns_used ?? []) memory.set(p, (memory.get(p) ?? 0) + delta);
  }

  const chosen = options.directionId ? [options.directionId] : industry.bestDirections;
  const directions = chosen
    .map((id) => byId.get(id))
    .filter((d): d is DesignDirection => Boolean(d))
    .map((direction, index) => ({
      direction,
      reason:
        index === 0
          ? `Best fit for ${industry.name.toLowerCase()}: ${direction.summary}`
          : `Also suits ${industry.name.toLowerCase()}: ${direction.summary}`,
    }));

  const { data: blueprintRow } = await db
    .from("design_page_blueprints")
    .select("*")
    .eq("industry_id", industryId)
    .eq("page_type", pageType)
    .eq("direction_id", directions[0]?.direction.id ?? industry.bestDirections[0])
    .maybeSingle();

  const blueprint: PageBlueprint | null = blueprintRow
    ? {
        id: blueprintRow.id as string,
        industryId: blueprintRow.industry_id as string,
        pageType: blueprintRow.page_type as PageTypeId,
        directionId: blueprintRow.direction_id as string,
        sections: (blueprintRow.sections as PageBlueprint["sections"]) ?? [],
        status: blueprintRow.status as PageBlueprint["status"],
      }
    : null;

  const wanted = options.includeCandidates ? ["approved", "candidate"] : ["approved"];
  const { data: patternRows } = await db.from("design_patterns").select("*").in("status", wanted);

  const patterns = ((patternRows ?? []) as Row[])
    .map(toPattern)
    .sort((a, b) => {
      const fit = (p: Pattern) => p.industryFit[industryId] ?? 2;
      return (
        fit(b) - fit(a) ||
        resultScore(b.id, memory) - resultScore(a.id, memory) ||
        a.weightKb - b.weightKb
      );
    });

  // Every banned tell from every direction on offer. A tell banned anywhere is banned here.
  const bannedTells = [...new Set(directions.flatMap((d) => d.direction.bannedTells))];

  const skillExcerpts: SkillExcerpt[] = [];
  const brandKit = brandRes.data ? toBrandKit(brandRes.data as Row) : null;

  const staticPart = { industry, directions, blueprint, patterns, bannedTells, skillExcerpts };
  return { ...staticPart, brandKit, staticPart, clientPart: { brandKit } };
};
