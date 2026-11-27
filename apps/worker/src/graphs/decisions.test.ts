import { describe, expect, it } from "vitest";
import { averagePosition, clickDrops } from "./radar";
import { watchVerdict } from "./ship";
import { pathForFile } from "./fix";

describe("Radar (T06 and Search Rankings)", () => {
  const end = new Date("2026-11-25");
  const day = (n: number) => new Date(end.getTime() - n * 86_400_000).toISOString().slice(0, 10);
  it("flags pages whose clicks fell 30% or more week on week", () => {
    const rows = [
      ...Array.from({ length: 7 }, (_, i) => ({ date: day(i + 7), page: "https://x.example/a", clicks: 10 })),
      ...Array.from({ length: 7 }, (_, i) => ({ date: day(i), page: "https://x.example/a", clicks: 4 })),
      ...Array.from({ length: 14 }, (_, i) => ({ date: day(i), page: "https://x.example/b", clicks: 10 })),
      { date: day(9), page: "https://x.example/tiny", clicks: 5 },
    ];
    expect(clickDrops(rows, end)).toEqual([{ page: "https://x.example/a", before: 70, after: 28 }]);
  });
  it("weights average position by impressions", () => {
    expect(
      averagePosition([
        { impressions: 100, position: 2 },
        { impressions: 300, position: 10 },
        { impressions: 0, position: 1 },
      ]),
    ).toBe(8);
    expect(averagePosition([])).toBeNull();
  });
});

describe("Sentinel rollback rule", () => {
  it("rolls back when LCP clearly worsens past the good threshold", () => {
    expect(
      watchVerdict({ lcpMs: 1800, botWords: 100 }, { status: 200, lcpMs: 4200, botWords: 100 }).worse,
    ).toBe(true);
    expect(
      watchVerdict({ lcpMs: 1800, botWords: 100 }, { status: 200, lcpMs: 2100, botWords: 100 }).worse,
    ).toBe(false);
  });
  it("rolls back on errors and lost bot readable words", () => {
    expect(watchVerdict({ lcpMs: 1800 }, { status: 500, lcpMs: 1800, botWords: 0 }).reasons[0]).toMatch(
      /500/,
    );
    expect(watchVerdict({ botWords: 200 }, { status: 200, lcpMs: null, botWords: 100 }).worse).toBe(true);
  });
});

describe("fix paths", () => {
  it("maps changed files to the page they serve", () => {
    expect(pathForFile("index.html")).toBe("/");
    expect(pathForFile("about.html")).toBe("/about");
    expect(pathForFile("projects/index.html")).toBe("/projects");
    expect(pathForFile("public/robots.txt")).toBe("/");
  });
});
