import { describe, expect, it } from "vitest";
import {
  countAnsweredSections,
  livePublications,
  pageStage,
  pathLabel,
  pathOf,
  recommendationsByPath,
  servedPath,
  sortStructureRows,
  stageText,
  tabLabel,
  type BriefRow,
  type PageStageInput,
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

/** The page under test, with nothing happening to it until a case says otherwise. */
const input = (over: Partial<PageStageInput> = {}): PageStageInput => ({
  path: "/",
  sectionCount: 7,
  brief: null,
  recommendations: [],
  livePublications: [],
  ...over,
});

describe("The pill on a page tab", () => {
  it("says not started when nobody has touched the page", () => {
    const stage = pageStage(input());
    expect(stage).toEqual({ stage: "not_started", sectionsDone: 0, sectionCount: 7 });
    expect(stageText(stage)).toBe("Not started");
  });

  it("counts the sections done while the brief is being filled in", () => {
    const stage = pageStage(
      input({
        brief: brief({ a: answered, b: { ...answered, copy: null, skipped: true }, c: { copy: null } }),
      }),
    );
    expect(stage).toEqual({ stage: "brief_in_progress", sectionsDone: 2, sectionCount: 7 });
    expect(stageText(stage)).toBe("Brief in progress, 2 of 7 sections done");
  });

  it("says options are ready once designs have been shown", () => {
    const stage = pageStage(
      input({
        sectionCount: 4,
        brief: brief({ a: answered }, "ready"),
        recommendations: [rec("r1", "shown"), rec("r2", "shown")],
      }),
    );
    expect(stage.stage).toBe("options_ready");
    expect(stageText(stage)).toBe("Options ready");
  });

  it("says picked and building once one of them is chosen", () => {
    const stage = pageStage(
      input({
        brief: brief({ a: answered }, "building"),
        recommendations: [rec("r1", "picked"), rec("r2", "shown")],
      }),
    );
    expect(stage.stage).toBe("picked_building");
    expect(stageText(stage)).toBe("Picked and building");
  });

  it("stays on picked and building while a built design waits for approval", () => {
    const stage = pageStage(input({ recommendations: [rec("r1", "built")] }));
    expect(stage.stage).toBe("picked_building");
  });

  it("says the preview is published when the design went up beside the page", () => {
    // The published change put a page at an address of its own. The page the client has today is
    // untouched, so this page is not live however long that published page has been up, and the
    // pill says what did happen rather than leaving it on building.
    const stage = pageStage(
      input({
        path: "/",
        recommendations: [rec("r1", "built")],
        livePublications: livePublications([
          { payload: { recommendation_id: "r1", files: ["public/design-preview/home.html"] } },
        ]),
      }),
    );
    expect(stage.stage).toBe("preview_published");
    expect(stageText(stage)).toBe("Preview published, not live yet");
  });

  it("does not call a page live on the strength of a design published at another address", () => {
    const stage = pageStage(
      input({
        path: "/contact",
        recommendations: [rec("r1", "built")],
        livePublications: [{ recommendationId: "r1", paths: ["/"] }],
      }),
    );
    expect(stage.stage).toBe("preview_published");
  });

  it("stays on picked and building when a published change put no page anywhere", () => {
    const stage = pageStage(
      input({
        recommendations: [rec("r1", "built")],
        livePublications: [{ recommendationId: "r1", paths: [] }],
      }),
    );
    expect(stage.stage).toBe("picked_building");
  });

  it("says live once a design has replaced the page itself", () => {
    const stage = pageStage(
      input({
        path: "/contact",
        sectionCount: 4,
        brief: brief({ a: answered }, "built"),
        recommendations: [rec("r1", "built"), rec("r2", "shown")],
        livePublications: livePublications([
          { payload: { recommendation_id: "r1", files: ["public/contact.html"] } },
        ]),
      }),
    );
    expect(stage.stage).toBe("live");
    expect(stageText(stage)).toBe("Live");
  });

  it("says live for the front page when the design replaced its index file", () => {
    const stage = pageStage(
      input({
        recommendations: [rec("r1", "built")],
        livePublications: livePublications([
          { payload: { recommendation_id: "r1", files: ["public/index.html"] } },
        ]),
      }),
    );
    expect(stage.stage).toBe("live");
  });

  it("never counts more sections done than the page has", () => {
    const stage = pageStage(
      input({ sectionCount: 1, brief: brief({ a: answered, b: answered, c: answered }) }),
    );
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

describe("Where a published change actually put a page", () => {
  it("drops the folder a build publishes from and the file extension", () => {
    expect(servedPath("public/design-preview/home.html")).toBe("/design-preview/home");
    expect(servedPath("dist/contact.html")).toBe("/contact");
    expect(servedPath("src/pages/contact.tsx")).toBe("/src/pages/contact");
  });

  it("reads an index file as the folder it sits in", () => {
    expect(servedPath("public/index.html")).toBe("/");
    expect(servedPath("public/contact/index.html")).toBe("/contact");
  });

  it("reads the published addresses off the changes that went live", () => {
    expect(
      livePublications([
        { payload: { recommendation_id: "r1", files: ["public/contact.html"] } },
        { payload: { files: ["public/contact.html"] } },
        { payload: null },
      ]),
    ).toEqual([{ recommendationId: "r1", paths: ["/contact"] }]);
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

  it("keeps only the part of the title in front of the first separator", () => {
    expect(tabLabel({ title: "Custom furniture | Some firm, somewhere", path: "/x" })).toBe(
      "Custom furniture",
    );
    expect(tabLabel({ title: "Get in touch - Some firm", path: "/x" })).toBe("Get in touch");
  });

  it("keeps a short title that has no separator in it", () => {
    expect(tabLabel({ title: "  What we do  ", path: "/x" })).toBe("What we do");
  });

  it("falls back to the address when the title is empty or still too long", () => {
    expect(tabLabel({ title: null, path: "/custom-furniture" })).toBe("Custom furniture");
    expect(tabLabel({ title: "   ", path: "/custom_furniture/" })).toBe("Custom furniture");
    expect(
      tabLabel({ title: "A title with no separator that runs on and on and on", path: "/our-work" }),
    ).toBe("Our work");
  });

  it("names the front page from its address when it has no usable title", () => {
    expect(tabLabel({ title: null, path: "/" })).toBe("Home");
    expect(pathLabel("/")).toBe("Home");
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
});
