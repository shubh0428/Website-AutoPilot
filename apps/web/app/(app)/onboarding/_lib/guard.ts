import "server-only";
import { z } from "zod";
import { canAdmin, requireSite, type SiteContext } from "@/lib/auth";

export interface WizardSite extends SiteContext {
  step: number;
  doneAt: string | null;
}

// requireSite selects every column; SiteRow only types the ones the dashboard uses.
const progressSchema = z.object({
  onboarding_step: z.number().int().min(1).max(8).catch(1),
  onboarding_done_at: z.string().nullable().catch(null),
});

/** The signed in user's site with its saved onboarding step. RLS limits it to their own orgs. */
export async function wizardSite(org: string, siteId: string): Promise<WizardSite> {
  const ctx = await requireSite(org, siteId);
  const progress = progressSchema.parse(ctx.site);
  return { ...ctx, step: progress.onboarding_step, doneAt: progress.onboarding_done_at };
}

export type Guarded = { ok: true; ctx: WizardSite } | { ok: false; error: string };

/** Server actions that change the site or store keys: owners and admins only. */
export async function adminSite(org: string, siteId: string): Promise<Guarded> {
  const ctx = await wizardSite(org, siteId);
  if (!canAdmin(ctx.role)) return { ok: false, error: "Only owners and admins can set up this site." };
  return { ok: true, ctx };
}

const serviceAccountSchema = z.object({ client_email: z.string().email() });

/** The Google service account email clients add to Search Console, Analytics and Business Profile. */
export function serviceAccountEmail(): string | null {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const parsed = serviceAccountSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.client_email : null;
  } catch {
    return null;
  }
}
