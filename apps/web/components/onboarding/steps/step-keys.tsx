import { supabaseServer } from "@/lib/supabase/server";
import { CHECKLIST, type ChecklistKey } from "@/components/connections/checklist";
import { serviceAccountEmail } from "@/app/(app)/onboarding/_lib/guard";
import { KeyCards, type CardId, type KeyCardData, type KeyContext } from "../key-cards";
import { CMS_PLATFORMS } from "../key-fields";
import { StepFooter } from "../step-footer";
import type { ConnStatus, KeyKind, MappedTable, TableLabel } from "../types";
import type { StepProps } from "./types";

const CARDS: { id: CardId; checklist: ChecklistKey; title: string; types: string[] }[] = [
  { id: "github", checklist: "github", title: "GitHub", types: ["github"] },
  { id: "vercel", checklist: "host_account", title: "Vercel", types: ["vercel"] },
  {
    id: "cms",
    checklist: "cms",
    title: "CMS or store",
    types: ["wordpress", "shopify", "webflow", "sanity", "contentful", "strapi"],
  },
  { id: "database", checklist: "database", title: "Database", types: ["database"] },
  { id: "gsc", checklist: "gsc", title: "Search Console", types: ["gsc"] },
  { id: "ga4", checklist: "ga4", title: "Google Analytics 4", types: ["ga4"] },
  { id: "bing", checklist: "bing", title: "Bing", types: ["bing"] },
  { id: "gbp", checklist: "gbp", title: "Business Profile", types: ["gbp"] },
  { id: "edge", checklist: "dns", title: "DNS or edge", types: ["edge", "dns"] },
];

const RANK: Record<ConnStatus, number> = {
  connected: 3,
  connecting: 2,
  needs_attention: 1,
  not_connected: 0,
};
const TYPE_LABEL: Record<string, string> = Object.fromEntries(CMS_PLATFORMS.map((p) => [p.kind, p.label]));

const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  "connected:github": {
    tone: "ok",
    text: "The GitHub App is installed. Now tell us which repository holds this site.",
  },
  "error:app": {
    tone: "error",
    text: "Our GitHub App is not set up yet, so GitHub cannot be connected today.",
  },
  "error:role": { tone: "error", text: "Only owners and admins can connect GitHub for this site." },
  "error:install": { tone: "error", text: "GitHub did not finish the install. Try again." },
};

const LABELS: readonly TableLabel[] = ["content", "user", "lead", "payment", "system"];

export async function StepKeys({ org, siteId, base, canEdit, ctx, query }: StepProps) {
  const sb = await supabaseServer();
  const [{ data: conns }, { data: stack }, { data: map }] = await Promise.all([
    sb.from("connections").select("type, status, meta").eq("site_id", siteId),
    sb.from("site_stack").select("cms, builder").eq("site_id", siteId).maybeSingle(),
    sb
      .from("db_table_map")
      .select("table_name, label, columns, reason, confirmed, meta")
      .eq("site_id", siteId),
  ]);

  const meta: Record<string, Record<string, unknown>> = {};
  for (const c of conns ?? []) meta[c.type as string] = (c.meta as Record<string, unknown> | null) ?? {};

  const cards: KeyCardData[] = CARDS.map((card) => {
    const item = CHECKLIST.find((c) => c.key === card.checklist)!;
    let status: ConnStatus = "not_connected";
    let detail: string | undefined;
    let problem: string | undefined;
    for (const r of conns ?? []) {
      if (!card.types.includes(r.type as string)) continue;
      const s: ConnStatus = r.status === "revoked" ? "needs_attention" : (r.status as ConnStatus);
      if (RANK[s] < RANK[status]) continue;
      status = s;
      const m = meta[r.type as string] ?? {};
      const named = [
        typeof m.owner === "string" && typeof m.repo === "string" ? `${m.owner}/${m.repo}` : null,
        m.project_id,
        m.property,
        m.property_id,
        m.site_url,
        m.shop,
        m.route_pattern,
      ].find((v): v is string => typeof v === "string" && v.length > 0);
      detail = [TYPE_LABEL[r.type as string], named].filter(Boolean).join(": ") || undefined;
      problem = typeof m.check_error === "string" ? m.check_error : undefined;
    }
    if (card.id === "github" && status === "connected" && !(typeof meta.github?.repo === "string")) {
      status = "needs_attention";
      detail = "Installed: pick the repository";
    }
    return {
      id: card.id,
      title: card.title,
      need: item.need,
      unlocks: item.unlocks,
      status,
      detail,
      problem,
    };
  });

  const stackCms = (stack?.cms as string | null)?.toLowerCase() ?? "";
  const stackBuilder = (stack?.builder as string | null)?.toLowerCase() ?? "";
  const cmsDefault: KeyKind =
    CMS_PLATFORMS.find((p) => stackCms.includes(p.kind) || stackBuilder.includes(p.kind))?.kind ??
    "wordpress";

  const savedMap: MappedTable[] = (map ?? []).map((r) => {
    const m = (r.meta as Record<string, unknown> | null) ?? {};
    const str = (k: string) => {
      const v = m[k];
      return typeof v === "string" ? v : "";
    };
    const label = LABELS.find((l) => l === r.label) ?? "system";
    return {
      table: r.table_name as string,
      label,
      reason: (r.reason as string | null) ?? "set by you",
      columns: Array.isArray(r.columns) ? r.columns.filter((c): c is string => typeof c === "string") : [],
      confirmed: Boolean(r.confirmed),
      key: str("key"),
      publishColumn: str("publishColumn"),
      slugColumn: str("slugColumn"),
      urlPattern: str("urlPattern"),
    };
  });

  const noticeKey = query.connected
    ? `connected:${query.connected}`
    : query.error
      ? `error:${query.error}`
      : "";
  const keyCtx: KeyContext = {
    org,
    siteId,
    siteUrl: ctx.site.url,
    domain: ctx.site.domain,
    canEdit,
    githubAppReady: Boolean(process.env.GITHUB_APP_SLUG),
    serviceEmail: serviceAccountEmail(),
    meta,
    cmsDefault,
    savedMap,
    notice: NOTICES[noticeKey] ?? null,
  };
  const connected = cards.filter((c) => c.status === "connected").length;

  return (
    <>
      <p className="max-w-[68ch] text-[14px] text-muted">
        Hand over only what you have. Each card says what it unlocks; skip any of them and the agents still
        work, sending fixes as ready made packs where a key is missing.{" "}
        <span className="tabular">{connected}</span> of <span className="tabular">{cards.length}</span>{" "}
        connected.
      </p>
      <KeyCards cards={cards} ctx={keyCtx} />
      <StepFooter
        org={org}
        siteId={siteId}
        step={4}
        backHref={`${base}/3`}
        canEdit={canEdit}
        note={connected === 0 ? "No keys yet is fine. You can add them later in Connections." : undefined}
      />
    </>
  );
}
