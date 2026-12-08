import { describe, expect, it } from "vitest";
import {
  countAnsweredSections,
  liveRecommendationIds,
  pageStage,
  pathOf,
  recommendationsByPath,
  sortStructureRows,
  stageText,
  tabLabel,
  type BriefRow,
  type RecommendationRowForStage,
} from "./structure";

const brief = (answers: Record<string, unknown>, status = "in_progress"): BriefRow => ({
  path: "/x",
  answers,
  status,
});

const rec = (id: string, status: string, url: string | null = null): RecommendationRowForStage => ({
  id,
  page_type: "p1",
  page_url: url,
  status,
});

const answered = { copy: { headline: "A line" }, images: [], motion: null, skipped: false, prefilled: [] };

describe("The pill on a page tab", () => {
  it("says not started when nobody has touched the page", () => {
    const stage = pageStage({
      sectionCount: 7,
      brief: null,
      recommendations: [],
      liveRecommendationIds: [],
    });
    expect(stage).toEqual({ stage: "not_started", sectionsDone: 0, sectionCount: 7 });
    expect(stageText(stage)).toBe("Not started");
  });

  it("counts the sections done while the brief is being filled in", () => {
    const stage = pageStage({
      sectionCount: 7,
      brief: brief({ a: answered, b: { ...answered, copy: null, skipped: true }, c: { copy: null } }),
      recommendations: [],
      liveRecommendationIds: [],
    });
    expect(stage).toEqual({ stage: "brief_in_progress", sectionsDone: 2, sectionCount: 7 });
    expect(stageText(stage)).toBe("Brief in progress, 2 of 7 sections done");
  });

  it("says options are ready once designs have been shown", () => {
    const stage = pageStage({
      sectionCount: 4,
      brief: brief({ a: answered }, "ready"),
      recommendations: [rec("r1", "shown"), rec("r2", "shown")],
      liveRecommendationIds: [],
    });
    expect(stage.stage).toBe("options_ready");
    expect(stageText(stage)).toBe("Options ready");
  });

  it("says picked and building once one of them is chosen", () => {
    const stage = pageStage({
      sectionCount: 4,
      brief: brief({ a: answered }, "building"),
      recommendations: [rec("r1", "picked"), rec("r2", "shown")],
      liveRecommendationIds: [],
    });
    expect(stage.stage).toBe("picked_building");
    expect(stageText(stage)).toBe("Picked and building");
  });

  it("stays on picked and building while a built design waits for approval", () => {
    const stage = pageStage({
      sectionCount: 4,
      brief: null,
      recommendations: [rec("r1", "built")],
      liveRecommendationIds: ["other"],
    });
    expect(stage.stage).toBe("picked_building");
  });

  it("says live once the built design is published", () => {
    const stage = pageStage({
      sectionCount: 4,
      brief: brief({ a: answered }, "built"),
      recommendations: [rec("r1", "built"), rec("r2", "shown")],
      liveRecommendationIds: ["r1"],
    });
    expect(stage.stage).toBe("live");
    expect(stageText(stage)).toBe("Live");
  });

  it("never counts more sections done than the page has", () => {
    const stage = pageStage({
      sectionCount: 1,
      brief: brief({ a: answered, b: answered, c: answered }),
      recommendations: [],
      liveRecommendationIds: [],
    });
    expect(stage.sectionsDone).toBe(1);
  });

  it("leaves the count out when the page has no sections yet", () => {
    expect(stageText({ stage: "brief_in_progress", sectionsDone: 0, sectionCount: 0 })).toBe(
      "Brief in progress",
    );
  });
});

describe("Reading the answers", () => {
  it("counts an answer with pictures or movement, and ignores an empty one", () => {
    expect(
      countAnsweredSections({
        a: { images: [{ slot: 0, source: "keep", assetId: null }] },
        b: { motion: "fade_up" },
        c: { copy: null, images: [], motion: null, skipped: false },
        d: null,
      }),
    ).toBe(2);
  });

  it("treats anything that is not a map of answers as nothing done", () => {
    expect(countAnsweredSections(null)).toBe(0);
    expect(countAnsweredSections([{ copy: {} }])).toBe(0);
  });
});

describe("Ordering and naming the tabs", () => {
  it("puts the site's own front page first, then navigation order", () => {
    const rows = [
      { path: "/b", nav_order: 2 },
      { path: "/", nav_order: 9 },
      { path: "/a", nav_order: 1 },
    ];
    expect(sortStructureRows(rows).map((r) => r.path)).toEqual(["/", "/a", "/b"]);
  });

  it("takes the label off the row, never out of the code", () => {
    expect(tabLabel({ title: "  Whatever they called it  ", path: "/x" })).toBe("Whatever they called it");
    expect(tabLabel({ title: null, path: "/x" })).toBe("/x");
  });
});

describe("Matching designs to pages", () => {
  it("matches on the address first and falls back to the page type", () => {
    const pages = [
      { path: "/", pageType: "p1" },
      { path: "/x", pageType: "p2" },
    ];
    const byPath = recommendationsByPath(pages, [
      { id: "r1", page_type: "p2", page_url: "https://example.com/", status: "shown" },
      { id: "r2", page_type: "p2", page_url: null, status: "shown" },
    ]);
    expect(byPath.get("/")?.map((r) => r.id)).toEqual(["r1"]);
    expect(byPath.get("/x")?.map((r) => r.id)).toEqual(["r2"]);
  });

  it("reads a path out of an address, trailing slash or not", () => {
    expect(pathOf("https://example.com")).toBe("/");
    expect(pathOf("https://example.com/a/")).toBe("/a");
    expect(pathOf("/a")).toBe("/a");
    expect(pathOf("not an address")).toBe(null);
  });

  it("reads the published option ids off the changes that went live", () => {
    expect(liveRecommendationIds([{ payload: { recommendation_id: "r1" } }, { payload: {} }])).toEqual([
      "r1",
    ]);
  });
});
