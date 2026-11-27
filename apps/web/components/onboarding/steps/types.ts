import type { WizardSite } from "@/app/(app)/onboarding/_lib/guard";

export interface StepProps {
  ctx: WizardSite;
  org: string;
  siteId: string;
  /** `/onboarding/<org>/<siteId>` */
  base: string;
  canEdit: boolean;
  query: Record<string, string | undefined>;
}
