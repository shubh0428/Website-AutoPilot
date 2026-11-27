import { describe, expect, it } from "vitest";
import { ALL_RULES } from "@autopilot/core";
import { RULE_CATALOG } from "@autopilot/rules";
import { REGISTRY, ownersOf, fixOwnerOf } from "./registry";

describe("agent registry", () => {
  it("has 22 agents", () => {
    expect(REGISTRY).toHaveLength(22);
  });

  it("every rule R001 to R032 has at least one specific owner agent", () => {
    for (const id of ALL_RULES) {
      const specific = REGISTRY.filter((a) => a.owns.includes(id) && a.owns.length < ALL_RULES.length);
      expect(specific.length, `${id} has no owner`).toBeGreaterThan(0);
      expect(ownersOf(id).length).toBeGreaterThan(0);
    }
  });

  it("the problem library and the agent table agree on owners", () => {
    for (const rule of RULE_CATALOG) {
      for (const owner of rule.owners) {
        const agent = REGISTRY.find((a) => a.name === owner);
        expect(agent, `${owner} missing`).toBeDefined();
        expect(agent!.owns, `${owner} should own ${rule.id}`).toContain(rule.id);
      }
    }
  });

  it("every rule has a fix owner", () => {
    for (const id of ALL_RULES) expect(fixOwnerOf(id)).not.toBeNull();
  });
});
