import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  OPTION_ORDER,
  isOptionLabel,
  parseMix,
  readablePageType,
  type BrandKitRow,
  type FeedbackRow,
  type OptionLabel,
  type OptionView,
  type PageDesignView,
  type RecommendationRow,
  type SectionView,
} from "./types";

const REC_COLUMNS =
  "id, created_at, run_id, page_type, page_url, direction_id, blueprint_id, option_label, reason, preview_path, screenshot_desktop, screenshot_mobile, patterns_used, critic_scores, ai_tells_found, guardrails, status";

const KIT_COLUMNS =
  "id, logo_paths, colour_tokens, fonts, tone_of_voice, imagery_rules, motion_level, dos, donts, approved, approved_at, updated_at";

/** Long enough to look through a page of designs, short enough that a copied link soon stops working. */
const SIGNED_SECONDS = 900;

/** Statuses a client is allowed to see. Anything the Critic refused never reaches the dashboard. */
const CLIENT_STATUSES = ["shown", "picked", "not_quite", "built"];

/**
 * The Design tab is switched on per site by sites.features.design. The column is read straight off
 * the site row, which the page and the layout already have.
 */
export function designIsOn(site: object): boolean {
  if (!("features" in site)) return false;
  const features = site.features;
  if (!features || typeof features !== "object" || !("design" in features)) return false;
  return Boolean(features.design);
}

/** A logo is either a picture we stored or an address on the client's own site. */
const HTTP_URL = /^https?:\/\//i;

/**
 * Signed links for files in the private design bucket. Row level security already limits a member to
 * their own site's folder; the site id prefix is checked here as well so a bad path cannot be signed.
 */
export async function signDesignFiles(
  sb: SupabaseClient,
  siteId: string,
  paths: (string | null | undefined)[],
): Promise<Record<string, string>> {
  const wanted = [...new Set(paths.filter((p): p is string => Boolean(p)))]
    .filter((p) => p.startsWith(`${siteId}/`) && !p.includes(".."))
    .slice(0, 80);
  if (!wanted.length) return {};
  const { data } = await sb.storage.from("design").createSignedUrls(wanted, SIGNED_SECONDS);
  const out: Record<string, string> = {};
  for (const file of data ?? []) if (file.path && file.signedUrl) out[file.path] = file.signedUrl;
  return out;
}

interface BlueprintRow {
  id: string;
  page_type: string;
  sections: unknown;
}

function sectionsOf(row: BlueprintRow | undefined, names: Map<string, string>): SectionView[] {
  if (!row || !Array.isArray(row.sections)) return [];
  return (row.sections as Record<string, unknown>[])
    .map((s, i) => ({
      order: typeof s.order === "number" ? s.order : i,
      sectionType: typeof s.sectionType === "string" ? s.sectionType : "",
      copyGoal: typeof s.copyGoal === "string" ? s.copyGoal : "",
    }))
    .filter((s) => s.sectionType)
    .sort((a, b) => a.order - b.order)
    .map((s) => ({
      sectionType: s.sectionType,
      name: names.get(s.sectionType) ?? readablePageType(s.sectionType),
      copyGoal: s.copyGoal,
    }));
}

export interface DesignTabData {
  kit: BrandKitRow | null;
  logoUrls: string[];
  pages: PageDesignView[];
}

/** What the Design tab knows about the image generation key: whether it is saved, never the key. */
export interface ImageKeyState {
  saved: boolean;
  last4: string | null;
  savedAt: string | null;
}

/**
 * The image generation key is stored in Supabase Vault and only its id sits on the connection row,
 * so nothing here can return the key. The last four characters are kept so the owner can tell which
 * key is saved.
 */
export async function loadImageKey(sb: SupabaseClient, siteId: string): Promise<ImageKeyState> {
  const { data } = await sb
    .from("connections")
    .select("status, meta, last_checked_at")
    .eq("site_id", siteId)
    .eq("type", "image_gen")
    .maybeSingle();
  if (!data || data.status !== "connected") return { saved: false, last4: null, savedAt: null };
  const meta = (data.meta ?? {}) as Record<string, unknown>;
  return {
    saved: true,
    last4: typeof meta.last4 === "string" ? meta.last4 : null,
    savedAt: typeof data.last_checked_at === "string" ? data.last_checked_at : null,
  };
}

/**
 * Everything the Design tab shows, for one site. Every query filters by site_id and runs through row
 * level security as the signed in member, so a client only ever sees their own designs.
 */
export async function loadDesignTab(sb: SupabaseClient, siteId: string): Promise<DesignTabData> {
  const [
    { data: kitRow },
    { data: recRows },
    { data: pageTypeRows },
    { data: directionRows },
    { data: sectionTypeRows },
    { data: feedbackRows },
  ] = await Promise.all([
    sb.from("design_brand_kits").select(KIT_COLUMNS).eq("site_id", siteId).maybeSingle(),
    sb
      .from("design_recommendations")
      .select(REC_COLUMNS)
      .eq("site_id", siteId)
      .in("status", CLIENT_STATUSES)
      .order("created_at", { ascending: false })
      .limit(120),
    sb.from("design_page_types").select("id, name, purpose"),
    sb.from("design_directions").select("id, name, summary"),
    sb.from("design_section_types").select("id, name"),
    sb
      .from("design_feedback")
      .select("id, created_at, recommendation_id, verdict, reasons, note")
      .eq("site_id", siteId)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  const kit = (kitRow as BrandKitRow | null) ?? null;
  const recs = (recRows ?? []) as RecommendationRow[];
  const feedback = (feedbackRows ?? []) as FeedbackRow[];

  const blueprintIds = [...new Set(recs.map((r) => r.blueprint_id).filter((id): id is string => !!id))];
  const [{ data: blueprintRows }, signed] = await Promise.all([
    blueprintIds.length
      ? sb.from("design_page_blueprints").select("id, page_type, sections").in("id", blueprintIds)
      : Promise.resolve({ data: [] as BlueprintRow[] }),
    signDesignFiles(sb, siteId, [
      ...recs.flatMap((r) => [r.screenshot_desktop, r.screenshot_mobile, r.preview_path]),
      ...(kit?.logo_paths ?? []).filter((p) => !HTTP_URL.test(p)),
    ]),
  ]);

  const blueprints = new Map(((blueprintRows ?? []) as BlueprintRow[]).map((b) => [b.id, b]));
  const sectionNames = new Map(
    ((sectionTypeRows ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]),
  );
  const pageTypes = new Map(
    ((pageTypeRows ?? []) as { id: string; name: string; purpose: string }[]).map((p) => [p.id, p]),
  );
  const directions = new Map(
    ((directionRows ?? []) as { id: string; name: string; summary: string }[]).map((d) => [d.id, d]),
  );

  // Newest first already, so the first row of a page type belongs to the newest set.
  const byPage = new Map<string, RecommendationRow[]>();
  for (const rec of recs) {
    const list = byPage.get(rec.page_type);
    if (list) list.push(rec);
    else byPage.set(rec.page_type, [rec]);
  }

  const pages: PageDesignView[] = [];
  for (const [pageType, rows] of byPage) {
    const newest = rows[0]!;
    // One set is one Composer run. Older sets stay in the table but a client only looks at the latest.
    const latest = newest.run_id ? rows.filter((r) => r.run_id === newest.run_id) : rows.slice(0, 3);

    const options: OptionView[] = latest
      .filter((r) => isOptionLabel(r.option_label))
      .map((r) => {
        const direction = directions.get(r.direction_id);
        const overall = r.critic_scores?.overall;
        return {
          id: r.id,
          label: r.option_label as OptionLabel,
          // Composer writes one line per option saying what makes it different. The style summary is
          // only a fallback, and it reads the same for all three, so it explains nothing on its own.
          reason:
            r.reason ??
            (direction
              ? `${direction.name}: ${direction.summary}`
              : "Built from your brand kit and the plan for this page."),
          desktopUrl: r.screenshot_desktop ? (signed[r.screenshot_desktop] ?? null) : null,
          mobileUrl: r.screenshot_mobile ? (signed[r.screenshot_mobile] ?? null) : null,
          // Served by our own route, not a storage link: Supabase answers text/plain for stored HTML,
          // so a signed link shows the source code rather than the design.
          hasPreview: Boolean(r.preview_path),
          status: r.status,
          designScore: typeof overall === "number" ? Math.round(overall * 10) / 10 : null,
          aiTells: r.ai_tells_found?.length ?? 0,
        };
      })
      .sort((a, b) => OPTION_ORDER.indexOf(a.label) - OPTION_ORDER.indexOf(b.label));

    const ids = new Set(options.map((o) => o.id));
    const latestFeedback = feedback.find((f) => ids.has(f.recommendation_id));
    const meta = pageTypes.get(pageType);

    pages.push({
      pageType,
      pageName: meta?.name ?? readablePageType(pageType),
      pagePurpose: meta?.purpose ?? "",
      pageUrl: newest.page_url,
      sections: sectionsOf(blueprints.get(newest.blueprint_id ?? ""), sectionNames),
      options,
      askedAgain: options.some((o) => o.status === "not_quite") || latestFeedback?.verdict === "disliked",
      mix: latestFeedback?.verdict === "mixed" ? parseMix(latestFeedback.reasons ?? []) : {},
    });
  }

  pages.sort((a, b) => a.pageName.localeCompare(b.pageName));

  return {
    kit,
    logoUrls: (kit?.logo_paths ?? [])
      .map((p) => (HTTP_URL.test(p) ? p : (signed[p] ?? null)))
      .filter((u): u is string => Boolean(u)),
    pages,
  };
}
