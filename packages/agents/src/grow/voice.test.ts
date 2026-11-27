import { describe, expect, it } from "vitest";
import { shouldPropose, voiceNotes, voicePrompt, type VoiceHistoryItem } from "./voice";

const now = new Date("2026-11-28T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const rejected = (
  agent: string,
  kind: string,
  d: number,
  reason: string | null = null,
): VoiceHistoryItem => ({
  kind: "fix_outcome",
  variant: { agent, kind },
  result: { decision: "rejected", reason },
  created_at: daysAgo(d),
});

describe("C14 brand voice memory", () => {
  it("stops proposing after 2 rejections of the same agent and kind in 60 days", () => {
    const history = [
      rejected("Scribe", "content", 3, "Too salesy"),
      rejected("Scribe", "content", 20, "We never say cheap"),
    ];
    expect(shouldPropose("Scribe", "content", history, now)).toBe(false);
    expect(shouldPropose("Scribe", "code", history, now)).toBe(true);
    expect(shouldPropose("Lantern", "content", history, now)).toBe(true);
  });

  it("forgets rejections older than 60 days and ignores approvals", () => {
    const history: VoiceHistoryItem[] = [
      rejected("Scribe", "content", 3),
      rejected("Scribe", "content", 61),
      {
        kind: "fix_outcome",
        variant: { agent: "Scribe", kind: "content" },
        result: { decision: "approved" },
        created_at: daysAgo(1),
      },
    ];
    expect(shouldPropose("Scribe", "content", history, now)).toBe(true);
  });

  it("returns the client's reasons, newest first and without repeats", () => {
    const history = [
      rejected("Scribe", "content", 9, "Too salesy"),
      rejected("Scribe", "content", 2, "We never say cheap"),
      rejected("Herald", "outreach", 5, "too salesy"),
      rejected("Scribe", "content", 1, null),
    ];
    expect(voiceNotes(history)).toEqual(["We never say cheap", "too salesy"]);
    expect(voicePrompt(history)).toContain("- We never say cheap");
    expect(voicePrompt([])).toBe("");
  });
});
