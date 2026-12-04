import { describe, expect, it } from "vitest";
import { attentionGroups } from "./attention";

const blocked = (blockedBy: string | null) => ({ state: "blocked" as const, blockedBy });

describe("Agent floor attention counts", () => {
  it("says agents need a developer when no automatic fix covers their case", () => {
    const groups = attentionGroups([
      ...Array.from({ length: 6 }, () => blocked("coding_agent")),
      { state: "idle" as const, blockedBy: null },
    ]);
    expect(groups).toEqual([
      { state: "blocked", label: "need a developer", dot: "border border-muted", count: 6 },
    ]);
  });

  it("keeps a missing key separate, because the owner can connect that one", () => {
    const groups = attentionGroups([blocked("coding_agent"), blocked("gsc"), blocked("github")]);
    expect(groups.map((g) => `${g.count} ${g.label}`)).toEqual(["1 need a developer", "2 blocked"]);
  });

  it("counts work waiting on the owner and errors first", () => {
    const groups = attentionGroups([
      { state: "waiting_approval" as const, blockedBy: null },
      { state: "error" as const, blockedBy: null },
      blocked("coding_agent"),
    ]);
    expect(groups.map((g) => g.label)).toEqual(["waiting for you", "with errors", "need a developer"]);
  });

  it("shows nothing when every agent is fine", () => {
    expect(attentionGroups([{ state: "working" as const, blockedBy: null }])).toEqual([]);
  });
});
