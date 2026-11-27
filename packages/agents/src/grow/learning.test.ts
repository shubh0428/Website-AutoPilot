import { describe, expect, it } from "vitest";
import { aggregatePlaybook, clickDelta, sampleBeta, seededRandom, thompsonChoose } from "./learning";

describe("C13 Thompson sampler", () => {
  it("is repeatable with a seeded random source", () => {
    const arms = [
      { variant: "faq", successes: 3, trials: 10 },
      { variant: "listicle", successes: 5, trials: 10 },
    ];
    const a = Array.from(
      { length: 20 },
      (
        (r) => () =>
          thompsonChoose(arms, r)
      )(seededRandom(42)),
    );
    const b = Array.from(
      { length: 20 },
      (
        (r) => () =>
          thompsonChoose(arms, r)
      )(seededRandom(42)),
    );
    expect(a).toEqual(b);
  });

  it("mostly picks the arm with the better record but still explores", () => {
    const rand = seededRandom(7);
    const arms = [
      { variant: "guide", successes: 40, trials: 50 },
      { variant: "news", successes: 10, trials: 50 },
      { variant: "new_format", successes: 0, trials: 0 },
    ];
    const picks = new Map<string, number>();
    for (let i = 0; i < 2000; i++) {
      const v = thompsonChoose(arms, rand)!;
      picks.set(v, (picks.get(v) ?? 0) + 1);
    }
    expect(picks.get("guide")!).toBeGreaterThan(1500);
    expect(picks.get("news") ?? 0).toBeLessThan(20);
    expect(picks.get("new_format")!).toBeGreaterThan(0);
  });

  it("draws Beta samples with the right mean", () => {
    const rand = seededRandom(1);
    let sum = 0;
    for (let i = 0; i < 5000; i++) sum += sampleBeta(3, 7, rand);
    expect(sum / 5000).toBeCloseTo(0.3, 1);
    expect(thompsonChoose([], rand)).toBeNull();
  });
});

describe("C13 aggregation", () => {
  it("rolls outcomes into rows per niche, kind and variant", () => {
    const rows = aggregatePlaybook([
      { niche: "interior", kind: "agent", variant: "Scribe", success: true, uplift: 0.5 },
      { niche: "interior", kind: "agent", variant: "Scribe", success: false, uplift: null },
      { niche: "interior", kind: "agent", variant: "Scribe", success: true, uplift: 0.1 },
      { niche: "clinic", kind: "format", variant: "faq", success: true, uplift: null },
    ]);
    expect(rows).toEqual([
      { niche: "clinic", kind: "format", variant: "faq", successes: 1, trials: 1, mean_uplift: null },
      { niche: "interior", kind: "agent", variant: "Scribe", successes: 2, trials: 3, mean_uplift: 0.3 },
    ]);
  });

  it("measures clicks 28 days before and after on the changed pages only", () => {
    const liveAt = new Date("2026-09-01T10:00:00Z");
    const rows = [
      { date: "2026-08-20", page: "https://a.example/about", clicks: 10 },
      { date: "2026-09-10", page: "https://a.example/about/", clicks: 25 },
      { date: "2026-09-10", page: "https://a.example/other", clicks: 999 },
      { date: "2026-12-01", page: "https://a.example/about", clicks: 999 },
    ];
    expect(clickDelta(rows, ["/about"], liveAt, new Date("2026-11-01"))).toEqual({
      before: 10,
      after: 25,
      uplift: 1.5,
    });
    expect(clickDelta(rows, ["/about"], liveAt, new Date("2026-09-15"))).toBeNull();
    expect(clickDelta(rows, ["/missing"], liveAt, new Date("2026-11-01"))).toBeNull();
  });
});
