import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { canAdmin } from "@/lib/auth";
import { WizardShell } from "@/components/onboarding/wizard-shell";
import { StepBaseline } from "@/components/onboarding/steps/step-baseline";
import { StepFixes } from "@/components/onboarding/steps/step-fixes";
import { StepKeys } from "@/components/onboarding/steps/step-keys";
import { StepMap } from "@/components/onboarding/steps/step-map";
import { StepOn } from "@/components/onboarding/steps/step-on";
import { StepScan, StepUrl } from "@/components/onboarding/steps/step-scan";
import { StepStack } from "@/components/onboarding/steps/step-stack";
import type { StepProps } from "@/components/onboarding/steps/types";
import { wizardSite } from "../../../_lib/guard";
import { LAST_STEP, STEPS, wizardPath } from "../../../_lib/steps";

type Params = Promise<{ org: string; siteId: string; step: string }>;

const BODY: Record<number, (p: StepProps) => React.ReactNode | Promise<React.ReactNode>> = {
  1: StepUrl,
  2: StepScan,
  3: StepStack,
  4: StepKeys,
  5: StepMap,
  6: StepBaseline,
  7: StepFixes,
  8: StepOn,
};

const stepOf = (raw: string) => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= LAST_STEP ? n : null;
};

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const n = stepOf((await params).step);
  return { title: n ? `Setup: ${STEPS[n - 1]!.name}` : "Setup" };
}

export default async function WizardStepPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { org, siteId, step } = await params;
  const n = stepOf(step);
  if (!n) notFound();
  const ctx = await wizardSite(org, siteId);
  // Steps already reached (or all of them once setup is done) can be revisited; later ones cannot be skipped to.
  const reached = ctx.doneAt ? LAST_STEP : ctx.step;
  if (n > reached) redirect(wizardPath(org, siteId, reached));
  const sp = await searchParams;
  const query = Object.fromEntries(
    Object.entries(sp).map(([k, v]) => [k, typeof v === "string" ? v : undefined]),
  );
  const base = `/onboarding/${org}/${siteId}`;
  const Body = BODY[n]!;
  return (
    <WizardShell current={n} reached={reached} base={base} domain={ctx.site.domain}>
      <Body ctx={ctx} org={org} siteId={siteId} base={base} canEdit={canAdmin(ctx.role)} query={query} />
    </WizardShell>
  );
}
