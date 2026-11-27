import { redirect } from "next/navigation";
import { wizardSite } from "../../_lib/guard";
import { wizardPath } from "../../_lib/steps";

/** Sends the owner back to the step they saved last. */
export default async function WizardResume({ params }: { params: Promise<{ org: string; siteId: string }> }) {
  const { org, siteId } = await params;
  const ctx = await wizardSite(org, siteId);
  redirect(wizardPath(org, siteId, ctx.step));
}
