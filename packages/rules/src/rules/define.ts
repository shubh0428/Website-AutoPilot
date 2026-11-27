// Helper for rule modules: metadata comes from the catalog so ids, names and owners never drift.
import type { Rule, RuleContext, RuleFinding, RuleResult } from "@autopilot/core";
import { RULE_META_BY_ID } from "../catalog";

export type RuleOutcome = Omit<RuleResult, "ruleId">;

export function defineRule(id: string, test: (ctx: RuleContext) => RuleOutcome | Promise<RuleOutcome>): Rule {
  const meta = RULE_META_BY_ID[id];
  if (!meta) throw new Error(`Unknown rule ${id}`);
  return {
    id,
    family: meta.family,
    name: meta.name,
    costPlain: meta.costPlain,
    defaultTier: meta.defaultTier,
    owners: [...meta.owners],
    test: async (ctx) => ({ ruleId: id, ...(await test(ctx)) }),
  };
}

/** Passed when there are no findings. */
export const outcome = (findings: RuleFinding[]): RuleOutcome => ({
  passed: findings.length === 0,
  tested: true,
  findings,
});

/** Not enough data to test (for example no Search Console, no AI answers, no render). Never counts as passed. */
export const untested = (): RuleOutcome => ({ passed: false, tested: false, findings: [] });
