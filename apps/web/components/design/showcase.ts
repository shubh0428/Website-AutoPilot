import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AGENTS } from "@autopilot/core";
import { signScreenshots } from "@/app/(app)/[org]/sites/[siteId]/actions";
import { signDesignFiles } from "./load";
import {
  OPTION_ORDER,
  OPTION_TITLE,
  isOptionLabel,
  readablePageType,
  type OptionLabel,
  type RecommendationRow,
} from "./types";

const DESIGN_AGENTS: string[] = AGENTS.filter((a) => a.layer === "design").map((a) => a.name);

const REC_COLUMNS =
  "id, created_at, run_id, page_type, page_url, direction_id, blueprint_id, option_label, preview_path, screenshot_desktop, screenshot_mobile, patterns_used, critic_scores, ai_tells_found, guardrails, status";

interface FixRow {
  id: string;
  created_at: string;
  status: string;
  title_plain: string;
  pr_url: string | null;
  preview_url: string | null;
  live_at: string | null;
  before_metrics: Record<string, unknown> | null;
  after_metrics: Record<string, unknown> | null;
}

/** One row of the before and after table. A null value means we have not measured it, and says so. */
export interface ShowcaseMetric {
  label: string;
  before: string | null;
  after: string | null;
}

export interface ShowcaseOption {
  id: string;
  label: OptionLabel;
  title: string;
  reason: string;
  chosen: boolean;
  designScore: number | null;
}

export interface ShowcaseStep {
  at: string;
  text: string;
  href: string | null;
  linkLabel: string | null;
}

export interface ShowcaseData {
  pageName: string;
  pageUrl: string | null;
  beforeDesktopUrl: string | null;
  afterDesktopUrl: string | null;
  afterMobileUrl: string | null;
  options: ShowcaseOption[];
  metrics: ShowcaseMetric[];
  timeline: ShowcaseStep[];
  prUrl: string | null;
  previewUrl: string | null;
}

const asNumber = (value: unknown): number | null => (typeof value === "number" ? value : null);

function pick(source: Record<string, unknown> | null | undefined, keys: string[]): number | null {
  for (const key of keys) {
    const found = asNumber(source?.[key]);
    if (found !== null) return found;
  }
  return null;
}

const seconds = (ms: number | null) => (ms === null ? null : `${(ms / 1000).toFixed(1)} seconds`);
const words = (n: number | null) => (n === null ? null : `${n.toLocaleString("en-GB")} words`);

/**
 * The Showcase for one site: the page that was redesigned, what was offered, what changed, and the
 * trail from the brief to the pull request. Everything is read as it was recorded; where a number was
 * never measured the table says so rather than inventing one.
 */
export async function loadShowcase(sb: SupabaseClient, siteId: string): Promise<ShowcaseData | null> {
  const [
    { data: recRows },
    { data: fixRows },
    { data: eventRows },
    { data: pageTypeRows },
    { data: directionRows },
  ] = await Promise.all([
    sb
      .from("design_recommendations")
      .select(REC_COLUMNS)
      .eq("site_id", siteId)
      .in("status", ["shown", "picked", "not_quite", "built"])
      .order("created_at", { ascending: false })
      .limit(60),
    sb
      .from("fixes")
      .select(
        "id, created_at, status, title_plain, pr_url, preview_url, live_at, before_metrics, after_metrics",
      )
      .eq("site_id", siteId)
      .eq("agent", "Builder")
      .order("created_at", { ascending: false })
      .limit(1),
    sb
      .from("agent_events")
      .select("agent, kind, message_plain, created_at")
      .eq("site_id", siteId)
      .in("agent", DESIGN_AGENTS)
      .in("kind", ["finding", "published", "waiting_approval", "rolled_back"])
      .order("created_at", { ascending: false })
      .limit(20),
    sb.from("design_page_types").select("id, name"),
    sb.from("design_directions").select("id, name, summary"),
  ]);

  const recs = (recRows ?? []) as RecommendationRow[];
  const chosen = recs.find((r) => r.status === "built") ?? recs.find((r) => r.status === "picked") ?? null;
  if (!chosen) return null;

  const set = chosen.run_id
    ? recs.filter((r) => r.run_id === chosen.run_id)
    : recs.filter((r) => r.page_type === chosen.page_type).slice(0, 3);

  const fix = ((fixRows ?? []) as FixRow[])[0] ?? null;

  // The page as it is today: the last full scan kept a picture and the numbers that go with it.
  const { data: pageRow } = chosen.page_url
    ? await sb.from("pages").select("id").eq("site_id", siteId).eq("url", chosen.page_url).maybeSingle()
    : { data: null };
  const { data: snapshotRow } = pageRow
    ? await sb
        .from("page_snapshots")
        .select("screenshot_path, lighthouse, axe, word_count")
        .eq("site_id", siteId)
        .eq("page_id", pageRow.id)
        .eq("mode", "rendered")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };
  const snapshot = snapshotRow as {
    screenshot_path: string | null;
    lighthouse: Record<string, unknown> | null;
    axe: unknown;
    word_count: number | null;
  } | null;

  const [designUrls, beforeUrls] = await Promise.all([
    signDesignFiles(sb, siteId, [chosen.screenshot_desktop, chosen.screenshot_mobile]),
    snapshot?.screenshot_path
      ? signScreenshots(siteId, [snapshot.screenshot_path])
      : Promise.resolve<Record<string, string>>({}),
  ]);

  const overall = asNumber(chosen.critic_scores?.overall);
  const guardrails = chosen.guardrails ?? null;
  const afterLcp = pick(fix?.after_metrics, ["lcpMs"]) ?? pick(guardrails, ["lcpMs"]);
  const afterWords = pick(fix?.after_metrics, ["botWords"]) ?? pick(guardrails, ["botWordCount"]);
  const afterAxe = pick(guardrails, ["accessibilityIssues", "axeIssues"]);
  const beforeAxe = Array.isArray(snapshot?.axe) ? snapshot.axe.length : null;

  const metrics: ShowcaseMetric[] = [
    {
      label: "Design score",
      before: null,
      after: overall === null ? null : `${overall.toFixed(1)} out of 10`,
    },
    {
      label: "Machine made giveaways",
      before: null,
      after: String(chosen.ai_tells_found?.length ?? 0),
    },
    {
      label: "Speed score",
      before: pick(snapshot?.lighthouse, ["performance", "lighthousePerf"])?.toString() ?? null,
      after: pick(fix?.after_metrics, ["lighthousePerf"])?.toString() ?? null,
    },
    {
      label: "Main content appears",
      before: seconds(pick(snapshot?.lighthouse, ["lcpMs"]) ?? pick(fix?.before_metrics, ["lcpMs"])),
      after: seconds(afterLcp),
    },
    {
      label: "Accessibility problems",
      before: beforeAxe === null ? null : String(beforeAxe),
      after: afterAxe === null ? null : String(afterAxe),
    },
    {
      label: "Words a search engine can read",
      before: words(snapshot?.word_count ?? pick(fix?.before_metrics, ["botWords"])),
      after: words(afterWords),
    },
  ];

  const timeline: ShowcaseStep[] = (
    (eventRows ?? []) as { agent: string; kind: string; message_plain: string; created_at: string }[]
  )
    .map((e) => ({ at: e.created_at, text: `${e.agent}: ${e.message_plain}`, href: null, linkLabel: null }))
    .reverse();
  if (fix?.pr_url)
    timeline.push({
      at: fix.created_at,
      text: fix.title_plain || "Builder opened a pull request on your repository",
      href: fix.pr_url,
      linkLabel: "Pull request",
    });
  if (fix?.preview_url)
    timeline.push({
      at: fix.created_at,
      text: "A preview of the change was built for you to look at",
      href: fix.preview_url,
      linkLabel: "Preview",
    });
  if (fix?.live_at)
    timeline.push({ at: fix.live_at, text: "The change went live", href: null, linkLabel: null });

  const pageTypes = new Map(
    ((pageTypeRows ?? []) as { id: string; name: string }[]).map((p) => [p.id, p.name]),
  );
  const directions = new Map(
    ((directionRows ?? []) as { id: string; name: string; summary: string }[]).map((d) => [d.id, d]),
  );

  const options: ShowcaseOption[] = set
    .filter((r) => isOptionLabel(r.option_label))
    .map((r) => {
      const label = r.option_label as OptionLabel;
      const direction = directions.get(r.direction_id);
      return {
        id: r.id,
        label,
        title: OPTION_TITLE[label],
        reason: direction
          ? `${direction.name}: ${direction.summary}`
          : "Built from your brand kit and the plan for this page.",
        chosen: r.id === chosen.id,
        designScore: asNumber(r.critic_scores?.overall),
      };
    })
    .sort((a, b) => OPTION_ORDER.indexOf(a.label) - OPTION_ORDER.indexOf(b.label));

  return {
    pageName: pageTypes.get(chosen.page_type) ?? readablePageType(chosen.page_type),
    pageUrl: chosen.page_url,
    beforeDesktopUrl: snapshot?.screenshot_path ? (beforeUrls[snapshot.screenshot_path] ?? null) : null,
    afterDesktopUrl: chosen.screenshot_desktop ? (designUrls[chosen.screenshot_desktop] ?? null) : null,
    afterMobileUrl: chosen.screenshot_mobile ? (designUrls[chosen.screenshot_mobile] ?? null) : null,
    options,
    metrics,
    timeline,
    prUrl: fix?.pr_url ?? null,
    previewUrl: fix?.preview_url ?? null,
  };
}
