import type { Metadata } from "next";
import { Check, CircleAlert, Info } from "lucide-react";
import {
  billingEnabled,
  BILLING_OFF_MESSAGE,
  limitsFor,
  planById,
  PLANS,
  PRICES_CONFIRMED,
  requireOrg,
  type BillingStatus,
} from "@/lib/billing";
import { supabaseServer } from "@/lib/supabase/server";
import { cn } from "@/components/ui/cn";
import { OrgShell } from "@/components/billing/org-shell";
import { PlanButton } from "@/components/billing/plan-button";

export const metadata: Metadata = { title: "Billing" };

const STATUS: Record<BillingStatus, { label: string; tone: string }> = {
  trial: { label: "Free trial", tone: "border-line-strong text-fg" },
  active: { label: "Active", tone: "border-ok/60 text-ok" },
  past_due: { label: "Payment overdue", tone: "border-warn/60 text-warn" },
  canceled: { label: "Cancelled", tone: "border-bad/60 text-bad" },
};

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
const fmtInt = (n: number) => n.toLocaleString("en-GB");
const DAY_MS = 86_400_000;

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string }>;
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { org: orgSlug } = await params;
  const { checkout } = await searchParams;
  const ctx = await requireOrg(orgSlug);
  const { org, sites } = ctx;
  const sb = await supabaseServer();
  const siteIds = sites.map((s) => s.id);

  const [pageCounts, { data: panels }] = await Promise.all([
    Promise.all(
      siteIds.map(async (id) => {
        const { count } = await sb
          .from("pages")
          .select("id", { count: "exact", head: true })
          .eq("site_id", id);
        return count ?? 0;
      }),
    ),
    siteIds.length
      ? sb.from("prompt_panels").select("site_id, language").in("site_id", siteIds)
      : Promise.resolve({ data: [] as { site_id: string; language: string }[] }),
  ]);

  const limits = limitsFor(org.plan);
  const current = planById(org.plan);
  const status = STATUS[org.billing_status] ?? STATUS.trial;
  const isOwner = ctx.role === "owner";
  const enabled = billingEnabled();
  const usage = sites.map((s, i) => {
    const own = (panels ?? []).filter((p) => p.site_id === s.id);
    return {
      ...s,
      pages: pageCounts[i] ?? 0,
      languages: new Set([s.language, ...own.map((p) => p.language)]).size,
      panels: own.length,
    };
  });
  const trialEnd = org.trial_ends_at ? Date.parse(org.trial_ends_at) : null;
  const daysLeft = trialEnd ? Math.ceil((trialEnd - Date.now()) / DAY_MS) : null;
  const overSites = limits.maxSites !== null && sites.length > limits.maxSites;

  return (
    <OrgShell orgSlug={org.slug} orgName={org.name} firstSiteId={sites[0]?.id ?? null} current="billing">
      <div className="flex flex-col gap-8">
        <div>
          <h1 className="text-[24px] leading-8 font-semibold">Billing</h1>
          <p className="mt-1 max-w-[640px] text-[14px] text-muted">
            Plans are priced per site per month. Each plan sets how many pages, languages and AI prompt panels
            a site can have.
          </p>
        </div>

        {checkout === "done" ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-[10px] border border-ok/50 bg-surface p-4 text-[14px]"
          >
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-ok" strokeWidth={1.75} />
            Thanks, your payment went through. Your new plan shows here as soon as Stripe confirms it, usually
            within a minute.
          </p>
        ) : checkout === "cancelled" ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-[10px] border border-line bg-surface p-4 text-[14px]"
          >
            <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.75} />
            Checkout was cancelled. Nothing was charged.
          </p>
        ) : null}

        <section
          aria-labelledby="current-plan"
          className="rounded-[10px] border border-line bg-surface p-4 md:p-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex flex-col gap-2">
              <h2 id="current-plan" className="text-[13px] font-medium text-muted">
                Current plan
              </h2>
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-[32px] leading-10 font-semibold">{current?.name ?? "Free trial"}</p>
                <span
                  className={cn(
                    "inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium",
                    status.tone,
                  )}
                >
                  <span aria-hidden className="size-1.5 rounded-full bg-current" />
                  {status.label}
                </span>
              </div>
              {org.billing_status === "trial" && trialEnd && daysLeft !== null ? (
                <p className="tabular text-[14px] text-muted">
                  {daysLeft > 0
                    ? `Trial ends ${fmtDate(org.trial_ends_at!)}, ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left.`
                    : `Trial ended on ${fmtDate(org.trial_ends_at!)}.`}
                </p>
              ) : org.billing_status === "past_due" ? (
                <p className="text-[14px] text-warn">
                  The last payment did not go through. Update your card to keep the agents working.
                </p>
              ) : org.billing_status === "canceled" ? (
                <p className="text-[14px] text-muted">
                  The subscription has ended. The workspace runs on trial limits.
                </p>
              ) : null}
            </div>
            <dl className="flex gap-8">
              <div>
                <dt className="text-[13px] text-muted">Sites</dt>
                <dd className={cn("tabular text-[24px] leading-8 font-semibold", overSites && "text-warn")}>
                  {sites.length}
                  <span className="text-[14px] font-normal text-muted">
                    {limits.maxSites === null ? " (no limit)" : ` of ${limits.maxSites}`}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-[13px] text-muted">Billed sites</dt>
                <dd className="tabular text-[24px] leading-8 font-semibold">{Math.max(1, sites.length)}</dd>
              </div>
            </dl>
          </div>
          {overSites ? (
            <p className="mt-4 flex items-start gap-2 text-[14px] text-warn">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
              This workspace has more sites than the plan allows. Choose a bigger plan below.
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4">
            {enabled ? (
              isOwner && org.billing_customer_id ? (
                <PlanButton orgSlug={org.slug} plan="portal" label="Manage payment details..." />
              ) : (
                <p className="text-[14px] text-muted">
                  Card payments run through Stripe. We never see your card number.
                </p>
              )
            ) : (
              <p className="flex items-start gap-2 text-[14px] text-muted">
                <Info aria-hidden className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
                {BILLING_OFF_MESSAGE} Nothing is charged.
              </p>
            )}
          </div>
        </section>

        <section aria-labelledby="usage" className="flex flex-col gap-3">
          <div>
            <h2 id="usage" className="text-[20px] leading-7 font-semibold">
              Usage per site
            </h2>
            <p className="mt-1 text-[14px] text-muted">
              Compared with the limits of the {current?.name ?? "free trial"} plan.
            </p>
          </div>
          {usage.length === 0 ? (
            <p className="rounded-[10px] border border-line bg-surface p-4 text-[14px] text-muted">
              No sites yet. Add a site to see its pages, languages and prompt panels here.
            </p>
          ) : (
            <ul className="divide-y divide-line rounded-[10px] border border-line bg-surface">
              {usage.map((u) => (
                <li key={u.id} className="grid gap-3 p-4 md:grid-cols-[1.4fr_1fr_1fr_1fr] md:items-center">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-semibold">{u.name}</p>
                    <p className="truncate text-[13px] text-muted">{u.domain}</p>
                  </div>
                  <Meter label="Pages found" value={u.pages} limit={limits.pagesPerSite} />
                  <Meter label="Languages" value={u.languages} limit={limits.languagesPerSite} />
                  <Meter label="AI prompt panels" value={u.panels} limit={limits.promptPanelsPerSite} />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="plans" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="plans" className="text-[20px] leading-7 font-semibold">
              Plans
            </h2>
            {PRICES_CONFIRMED ? null : (
              <span className="inline-flex h-6 items-center rounded-full border border-warn/60 px-2 text-[12px] font-medium text-warn">
                Prices to be confirmed
              </span>
            )}
          </div>
          <p className="text-[14px] text-muted">
            {PRICES_CONFIRMED
              ? "Prices in euros per site per month, before VAT."
              : "These prices and limits are placeholders until we announce final pricing. Prices in euros per site per month, before VAT."}
            {isOwner ? "" : " Only the workspace owner can change the plan."}
          </p>
          <ul className="divide-y divide-line rounded-[10px] border border-line bg-surface">
            {PLANS.map((p) => {
              const isCurrent = org.plan === p.id && org.billing_status !== "canceled";
              return (
                <li
                  key={p.id}
                  className="grid gap-3 p-4 md:grid-cols-[1.2fr_0.8fr_1.8fr_auto] md:items-center md:gap-6"
                >
                  <div>
                    <h3 className="text-[16px] font-semibold">{p.name}</h3>
                    <p className="text-[13px] text-muted">{p.summary}</p>
                  </div>
                  <p>
                    <span className="tabular text-[20px] font-semibold">€{fmtInt(p.eurPerSiteMonth)}</span>
                    <span className="text-[13px] text-muted"> per site a month</span>
                  </p>
                  <ul className="flex flex-col gap-1 text-[13px]">
                    <li className="tabular">
                      Up to {fmtInt(p.pagesPerSite)} pages, {p.languagesPerSite}{" "}
                      {p.languagesPerSite === 1 ? "language" : "languages"} and {p.promptPanelsPerSite} AI
                      prompt {p.promptPanelsPerSite === 1 ? "panel" : "panels"} per site
                    </li>
                    <li className="tabular text-muted">
                      {p.maxSites === null
                        ? "Any number of sites"
                        : `Up to ${p.maxSites} ${p.maxSites === 1 ? "site" : "sites"}`}
                      {p.whiteLabel ? ", white label reports and dashboard" : ""}
                    </li>
                  </ul>
                  <div className="md:justify-self-end">
                    {isCurrent ? (
                      <span className="inline-flex h-9 items-center gap-1.5 text-[14px] font-medium text-ok">
                        <Check aria-hidden className="size-4" strokeWidth={1.75} />
                        Your plan
                      </span>
                    ) : isOwner ? (
                      <PlanButton orgSlug={org.slug} plan={p.id} label={`Choose ${p.name}...`} />
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </OrgShell>
  );
}

function Meter({ label, value, limit }: { label: string; value: number; limit: number }) {
  const over = value > limit;
  return (
    <div className="flex items-baseline justify-between gap-2 md:block">
      <p className="text-[13px] text-muted">{label}</p>
      <p className={cn("tabular text-[14px] font-medium", over && "text-warn")}>
        {fmtInt(value)} <span className="font-normal text-muted">of {fmtInt(limit)}</span>
        {over ? <span className="ml-1">, over the limit</span> : null}
      </p>
    </div>
  );
}
