import { supabaseServer } from "@/lib/supabase/server";
import { ActionButton } from "../action-button";
import {
  ApproverForm,
  BrandKitForm,
  CompetitorsForm,
  FactsConfirm,
  type CompetitorItem,
  type FactItem,
} from "../map-confirm";
import { StepFooter } from "../step-footer";
import type { StepProps } from "./types";

function Section({
  id,
  title,
  plain,
  children,
}: {
  id: string;
  title: string;
  plain: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
    >
      <div>
        <h2 id={id} className="text-[16px] font-semibold">
          {title}
        </h2>
        <p className="text-[13px] text-muted">{plain}</p>
      </div>
      {children}
    </section>
  );
}

export async function StepMap({ org, siteId, base, canEdit, ctx }: StepProps) {
  const sb = await supabaseServer();
  const [
    { data: facts },
    { data: kit },
    { data: members },
    { data: approver },
    { data: comps },
    { data: ledger },
  ] = await Promise.all([
    sb.from("facts").select("id, key, value, source_url, confirmed").eq("site_id", siteId).order("key"),
    sb.from("brand_kits").select("colors, banned_claims").eq("site_id", siteId).maybeSingle(),
    sb.rpc("org_member_emails", { _org: ctx.org.id }),
    sb.from("connections").select("meta").eq("site_id", siteId).eq("type", "email").maybeSingle(),
    sb.from("competitors").select("id, name, domain, source").eq("site_id", siteId).order("name"),
    sb
      .from("agent_runs")
      .select("status")
      .eq("site_id", siteId)
      .eq("job_type", "ledger")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const factItems: FactItem[] = (facts ?? []).map((f) => ({
    id: f.id as string,
    key: f.key as string,
    value: f.value,
    sourceUrl: (f.source_url as string | null) ?? null,
    confirmed: Boolean(f.confirmed),
  }));
  const colors: Record<string, unknown> = kit?.colors ?? {};
  const color = (k: string) => (typeof colors[k] === "string" ? String(colors[k]) : "");
  const banned = Array.isArray(kit?.banned_claims)
    ? kit.banned_claims.filter((b): b is string => typeof b === "string")
    : [];
  const memberEmails = ((members ?? []) as { email: string }[]).map((m) => m.email).filter(Boolean);
  const savedApprover: unknown = approver?.meta?.approver;
  const reading = ledger?.status === "queued" || ledger?.status === "running";

  return (
    <>
      <Section
        id="facts-h"
        title="Facts about your business"
        plain="Agents only ever state confirmed facts. Ledger suggests the ones it read on your pages; confirm the right ones or add your own."
      >
        {factItems.length === 0 ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-[14px] text-muted">
              {reading
                ? "Ledger is reading your pages for facts like your phone number, address and team size."
                : "No facts found on your pages yet. Add the important ones below."}
            </p>
            {!reading ? (
              <ActionButton
                action="readFacts"
                org={org}
                siteId={siteId}
                label="Read my pages again"
                variant="ghost"
                disabled={!canEdit}
              />
            ) : null}
          </div>
        ) : null}
        <FactsConfirm org={org} siteId={siteId} canEdit={canEdit} facts={factItems} />
      </Section>

      <div className="grid gap-6 xl:grid-cols-2">
        <Section
          id="brand-h"
          title="Brand kit"
          plain="Colours keep new pages on brand. Banned claims are things you never want said about you."
        >
          <BrandKitForm
            org={org}
            siteId={siteId}
            canEdit={canEdit}
            primary={color("primary")}
            secondary={color("secondary")}
            banned={banned}
          />
        </Section>
        <Section
          id="approver-h"
          title="Approver"
          plain="Who says yes to Amber and Red changes and gets the Monday report. Until set, approvals wait in the dashboard."
        >
          <ApproverForm
            org={org}
            siteId={siteId}
            canEdit={canEdit}
            members={memberEmails}
            current={typeof savedApprover === "string" ? savedApprover : (ctx.email ?? "")}
          />
        </Section>
      </div>

      <Section
        id="competitors-h"
        title="Competitors"
        plain="Optional. They make the AI answer panel and the gap analysis sharper."
      >
        <CompetitorsForm
          org={org}
          siteId={siteId}
          canEdit={canEdit}
          items={((comps ?? []) as CompetitorItem[]).map((c) => ({ ...c }))}
        />
      </Section>

      <StepFooter org={org} siteId={siteId} step={5} backHref={`${base}/4`} canEdit={canEdit} />
    </>
  );
}
