// Runs rules with error isolation. A rule that throws counts as not tested, never as passed.
import type { Rule, RuleContext, RuleResult } from "@autopilot/core";

export async function runRules(rules: readonly Rule[], ctx: RuleContext): Promise<RuleResult[]> {
  const out: RuleResult[] = [];
  for (const rule of rules) {
    try {
      const r = await rule.test(ctx);
      out.push({ ...r, ruleId: rule.id });
    } catch (e) {
      out.push({
        ruleId: rule.id,
        passed: false,
        tested: false,
        findings: [],
        error: (e as Error).message,
      } as RuleResult & { error: string });
    }
  }
  return out;
}

/** Stable fingerprint for an issue so repeated scans update one row instead of adding new ones. */
export function fingerprint(ruleId: string, pageUrl: string | undefined, titlePlain: string): string {
  const s = `${ruleId}|${pageUrl ?? ""}|${titlePlain.toLowerCase().replace(/\d+/g, "#")}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${ruleId}-${(h >>> 0).toString(36)}`;
}
