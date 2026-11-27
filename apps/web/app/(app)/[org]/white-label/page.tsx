import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { canAdmin } from "@/lib/auth";
import { planById, requireOrg } from "@/lib/billing";
import type { WhiteLabelField } from "@/lib/white-label";
import { OrgShell } from "@/components/billing/org-shell";
import { WhiteLabelForm } from "@/components/white-label/white-label-form";

export const metadata: Metadata = { title: "White label" };

const UNLOCKS = [
  "Your brand name and logo in the dashboard, the weekly reports and the one click approval pages.",
  "Your accent colour on buttons and highlights, checked so it stays readable in both themes.",
  "Reports and approval links on your own domain.",
  "Any number of client sites in one workspace.",
];

export default async function WhiteLabelPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: orgSlug } = await params;
  const { org, role, sites } = await requireOrg(orgSlug);
  const stored = org.white_label ?? {};
  const text = (k: WhiteLabelField) => {
    const v = stored[k];
    return typeof v === "string" ? v : "";
  };

  return (
    <OrgShell orgSlug={org.slug} orgName={org.name} firstSiteId={sites[0]?.id ?? null} current="white-label">
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-[24px] leading-8 font-semibold">White label</h1>
          <p className="mt-1 max-w-[640px] text-[14px] text-muted">
            Run your clients&apos; sites under your own brand. Your clients see your name, logo and colour
            instead of ours.
          </p>
        </div>

        {org.plan === "agency" ? (
          <WhiteLabelForm
            orgSlug={org.slug}
            canEdit={canAdmin(role)}
            initial={{
              name: text("name") || org.name,
              logoUrl: text("logoUrl"),
              accent: text("accent"),
              domain: text("domain"),
            }}
          />
        ) : (
          <section
            aria-labelledby="wl-unlocks"
            className="flex max-w-[720px] flex-col gap-4 rounded-[10px] border border-line bg-surface p-4 md:p-6"
          >
            <div>
              <h2 id="wl-unlocks" className="text-[20px] leading-7 font-semibold">
                Part of the Agency plan
              </h2>
              <p className="mt-1 text-[14px] text-muted">
                This workspace is on the {planById(org.plan)?.name ?? "free trial"}
                {planById(org.plan) ? " plan" : ""}. Moving to Agency adds:
              </p>
            </div>
            <ul className="flex flex-col gap-2.5">
              {UNLOCKS.map((u) => (
                <li key={u} className="flex items-start gap-2 text-[14px]">
                  <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" strokeWidth={1.75} />
                  {u}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
              <Link
                href={`/${org.slug}/billing`}
                data-variant="secondary"
                className="touch-target inline-flex h-9 items-center rounded-[8px] border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-line-strong"
              >
                See plans
              </Link>
              {role === "owner" ? null : (
                <p className="text-[13px] text-muted">Only the workspace owner can change the plan.</p>
              )}
            </div>
          </section>
        )}
      </div>
    </OrgShell>
  );
}
