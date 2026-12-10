import type { Metadata } from "next";
import { requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { ProofTag } from "@/components/scan/proof-tag";
import { ConnectionCards, type KeyState } from "@/components/connections/connection-cards";
import { CHECKLIST, type ChecklistKey, type ConnectionStatus } from "@/components/connections/checklist";

export const metadata: Metadata = { title: "Connections" };

const STACK_FIELDS = [
  { key: "host", label: "Host" },
  { key: "framework", label: "Framework" },
  { key: "cms", label: "CMS" },
  { key: "database", label: "Database" },
  { key: "builder", label: "Site builder" },
  { key: "cdn", label: "CDN" },
] as const;

const RANK: Record<ConnectionStatus, number> = {
  connected: 3,
  connecting: 2,
  needs_attention: 1,
  not_connected: 0,
};

interface ConnectionRow {
  type: string;
  status: string;
  meta: Record<string, unknown> | null;
  last_checked_at: string | null;
}

export default async function ConnectionsPage({
  params,
}: {
  params: Promise<{ org: string; siteId: string }>;
}) {
  const { org, siteId } = await params;
  const ctx = await requireSite(org, siteId);
  const sb = await supabaseServer();
  const [{ data: conns }, { data: stack }, { count: brandKits }, { data: competitors }] = await Promise.all([
    sb.from("connections").select("type, status, meta, last_checked_at").eq("site_id", siteId),
    sb
      .from("site_stack")
      .select("host, framework, cms, database, builder, cdn, confidence, confirmed")
      .eq("site_id", siteId)
      .maybeSingle(),
    sb.from("brand_kits").select("id", { count: "exact", head: true }).eq("site_id", siteId),
    sb.from("competitors").select("name, domain").eq("site_id", siteId).order("name"),
  ]);

  const rows = (conns ?? []) as ConnectionRow[];
  const fromTable = (types: string[]): KeyState => {
    let best: KeyState = { status: "not_connected" };
    for (const r of rows) {
      if (!types.includes(r.type)) continue;
      const status: ConnectionStatus =
        r.status === "revoked" ? "needs_attention" : (r.status as ConnectionStatus);
      if (RANK[status] >= RANK[best.status]) {
        const named = ["label", "approver", "account", "property", "repo"]
          .map((k) => r.meta?.[k])
          .find((v): v is string => typeof v === "string" && v.length > 0);
        const label = named ?? r.type;
        // The last check's plain English result (Radar writes meta.check_error) beats the label.
        const problem = typeof r.meta?.check_error === "string" ? r.meta.check_error : null;
        best = {
          status,
          detail: problem ?? (r.status === "revoked" ? `${label}: access was removed` : label),
        };
      }
    }
    return best;
  };

  const stackRow = stack as
    | (Record<string, string | null> & { confidence: Record<string, number> | null; confirmed: boolean })
    | null;
  const comps = (competitors ?? []) as { name: string; domain: string }[];

  const states = {} as Record<ChecklistKey, KeyState>;
  for (const c of CHECKLIST) states[c.key] = fromTable(c.types);
  states.url = { status: "connected", detail: ctx.site.url };
  states.hosting = stackRow?.host
    ? stackRow.confirmed
      ? { status: "connected", detail: stackRow.host }
      : { status: "needs_attention", detail: `Detected ${stackRow.host}, not confirmed yet` }
    : { status: "not_connected" };
  states.brand_kit =
    (brandKits ?? 0) > 0 ? { status: "connected", detail: "Brand kit saved" } : { status: "not_connected" };
  states.competitors =
    comps.length > 0
      ? {
          status: "connected",
          detail: `${comps.length} ${comps.length === 1 ? "competitor" : "competitors"}: ${comps.map((c) => c.name).join(", ")}`,
        }
      : { status: "not_connected" };

  const connected = CHECKLIST.filter((c) => states[c.key].status === "connected").length;
  const attention = CHECKLIST.filter((c) => states[c.key].status === "needs_attention").length;
  const detected = STACK_FIELDS.filter((f) => stackRow?.[f.key]);
  const base = `/${org}/sites/${siteId}`;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-[24px] leading-8 font-semibold">Connections</h1>
          <p className="max-w-[68ch] text-[14px] text-muted">
            Only the live URL is required. Every other key unlocks more of the autopilot, and none of them
            blocks the rest. Each key is the smallest one that works, and you can remove it at any time.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div>
            <p className="tabular text-[24px] leading-8 font-semibold">
              {connected}
              <span className="text-[16px] font-normal text-muted"> of {CHECKLIST.length}</span>
            </p>
            <p className="text-[13px] text-muted">keys connected</p>
          </div>
          <div
            aria-hidden
            className="flex h-10 items-end gap-0.5"
            title={`${connected} of ${CHECKLIST.length} connected`}
          >
            {CHECKLIST.map((c) => (
              <span
                key={c.key}
                className={
                  states[c.key].status === "connected"
                    ? "h-full w-1.5 rounded-full bg-ok"
                    : states[c.key].status === "needs_attention"
                      ? "h-2/3 w-1.5 rounded-full bg-warn"
                      : "h-1/3 w-1.5 rounded-full bg-line-strong"
                }
              />
            ))}
          </div>
        </div>
      </div>

      <section aria-labelledby="stack-h" className="rounded-[10px] border border-line bg-surface p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="stack-h" className="text-[16px] font-semibold">
            Detected stack
          </h2>
          {attention > 0 ? (
            <p className="text-[13px] text-warn">
              {attention} {attention === 1 ? "key needs" : "keys need"} attention
            </p>
          ) : null}
        </div>
        {detected.length === 0 ? (
          <p className="mt-2 max-w-[68ch] text-[14px] text-muted">
            Nothing detected yet. Scout reads your site&apos;s headers, scripts and DNS during a full scan to
            tell which host, framework, CMS and database you use. That decides how fixes reach your live site.
          </p>
        ) : (
          <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {detected.map((f) => {
              const conf = stackRow?.confidence?.[f.key];
              return (
                <div
                  key={f.key}
                  className="flex flex-col gap-1 rounded-[8px] border border-line bg-surface-2 p-3"
                >
                  <dt className="text-[13px] text-muted">{f.label}</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-medium">{stackRow?.[f.key]}</span>
                    {typeof conf === "number" ? (
                      <span className="tabular text-[13px] text-muted">
                        {Math.round(conf <= 1 ? conf * 100 : conf)}% sure
                      </span>
                    ) : null}
                    <ProofTag verified={Boolean(stackRow?.confirmed)} className="ml-auto" />
                  </dd>
                </div>
              );
            })}
          </dl>
        )}
      </section>

      <ConnectionCards
        states={states}
        factsHref={`${base}/facts`}
        approvalsHref={`${base}/approvals`}
        keyCtx={{
          org,
          siteId,
          siteUrl: ctx.site.url,
          domain: ctx.site.domain,
          canEdit: ctx.role === "owner" || ctx.role === "admin",
          githubAppReady: false,
          serviceEmail: null,
          // Only settings that are not secret, so a saved key shows as its last four characters and
          // never as itself.
          meta: Object.fromEntries(rows.map((r) => [r.type, (r.meta ?? {}) as Record<string, unknown>])),
          cmsDefault: "wordpress",
          savedMap: [],
          notice: null,
        }}
      />
    </div>
  );
}
