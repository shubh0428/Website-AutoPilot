// The 22 agents and the rules each one owns (spec section 6).
// Ownership invariant (unit tested): every rule R001 to R032 has at least one owner here.
import { AGENTS, type AgentMeta, type AgentName } from "@autopilot/core";
import { RULE_CATALOG } from "@autopilot/rules";

export const REGISTRY: readonly AgentMeta[] = AGENTS;

/** Fix and sense owners per rule, from the problem library "Fixed by" column. */
export function ownersOf(ruleId: string): AgentName[] {
  const fromCatalog = RULE_CATALOG.find((r) => r.id === ruleId)?.owners ?? [];
  const fromAgents = REGISTRY.filter((a) => a.owns.includes(ruleId) && a.owns.length < 32).map((a) => a.name);
  return Array.from(new Set([...fromCatalog, ...fromAgents]));
}

/** The agent that drafts the fix for a rule: the first owner in the library that is a Fix or Grow agent. */
export function fixOwnerOf(ruleId: string): AgentName | null {
  const owners = RULE_CATALOG.find((r) => r.id === ruleId)?.owners ?? [];
  const fixer = owners.find((o) => {
    const layer = REGISTRY.find((a) => a.name === o)?.layer;
    return layer === "fix" || layer === "grow";
  });
  return fixer ?? owners[0] ?? null;
}
