// Risk tiers and approval logic (spec sections 7, 10 and 30).
import type { ApprovalMode, Tier } from "./types";

export const TIERS: readonly Tier[] = ["green", "amber", "red"] as const;

export const TIER_LABEL: Record<Tier, string> = {
  green: "Green, automatic",
  amber: "Amber, one click approval",
  red: "Red, always a human",
};

const DAY_MS = 86_400_000;
export const TRUST_MONTH_DAYS = 30;
export const TRUST_MIN_APPROVED_FIXES = 10;

export interface ApprovalSite {
  approvalMode: ApprovalMode;
  trustMonthStarted: string | null;
}

export function inTrustMonth(site: ApprovalSite, now: Date = new Date()): boolean {
  if (!site.trustMonthStarted) return false;
  const started = new Date(site.trustMonthStarted).getTime();
  return now.getTime() - started < TRUST_MONTH_DAYS * DAY_MS;
}

/**
 * Who has to approve a change.
 * strict: every change waits for a person (month one default).
 * standard: Green ships automatically, Amber and Red wait.
 * trusted: Green and Amber ship automatically, Red always waits.
 * Red is always a human, whatever the mode.
 */
export function needsApproval(tier: Tier, site: ApprovalSite): boolean {
  if (tier === "red") return true;
  if (site.approvalMode === "strict") return true;
  if (site.approvalMode === "standard") return tier !== "green";
  return false; // trusted, green or amber
}

/** Month one runs Green as Amber unless the owner opted in (spec section 7). */
export function effectiveTier(tier: Tier, site: ApprovalSite, now: Date = new Date()): Tier {
  if (tier === "green" && inTrustMonth(site, now) && site.approvalMode === "strict") return "amber";
  return tier;
}

/** Spec section 30: after 30 days and at least 10 approved fixes with no rollback, suggest standard. */
export function suggestedApprovalMode(
  site: ApprovalSite,
  stats: { approvedFixes: number; rollbacks: number },
  now: Date = new Date(),
): ApprovalMode {
  if (site.approvalMode !== "strict") return site.approvalMode;
  if (inTrustMonth(site, now)) return "strict";
  if (stats.approvedFixes >= TRUST_MIN_APPROVED_FIXES && stats.rollbacks === 0) return "standard";
  return "strict";
}

/** Spec section 10: auto merge only when every condition holds. */
export function canAutoMerge(input: {
  tier: Tier;
  checksGreen: boolean;
  judgePassed: boolean;
  autoMergeEnabled: boolean;
  branchProtectionAllows: boolean;
  site: ApprovalSite;
}): boolean {
  return (
    input.tier === "green" &&
    input.checksGreen &&
    input.judgePassed &&
    input.autoMergeEnabled &&
    input.branchProtectionAllows &&
    !needsApproval(input.tier, input.site)
  );
}
