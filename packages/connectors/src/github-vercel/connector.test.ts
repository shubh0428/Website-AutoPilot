import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { hasDashes } from "@autopilot/core";
import { siteConnectorContract } from "../contract.testkit";
import { MockGitHub } from "../github/mock";
import { fixBranchName } from "../github/types";
import { MockVercel } from "../vercel/mock";
import { GitHubVercelConnector, MergeBlockedError, renderPrBody } from "./connector";

const SITE = {
  "index.html": "<html><head><title>Studio Nord</title></head><body><h1>Home</h1></body></html>",
  "about.html": "<html><body><h1>About</h1></body></html>",
  "404.html": "<html><body>Not found</body></html>",
};

async function harness(opts: { requiredReviews?: number } = {}) {
  const github = new MockGitHub({ files: SITE, requiredReviews: opts.requiredReviews });
  const vercel = new MockVercel();
  await vercel.attach(github, new Map(Object.entries(SITE)));
  const connector = new GitHubVercelConnector({
    github,
    vercel,
    repo: { owner: "studio", repo: "site" },
    vercelProjectId: "prj_test",
    appUrl: "http://localhost:3000/studio/sites/1",
    pollMs: 20,
    previewTimeoutMs: 5000,
  });
  const change: ChangeRequest = {
    siteId: "s1",
    issueId: "i1",
    agent: "Gatekeeper",
    tier: "green",
    titlePlain: "Add a robots.txt that welcomes AI crawlers",
    whyPlain: "AI assistants could not tell which pages they may read.",
    evidence: { urls: ["https://studionord.example/robots.txt"], verified: true },
    kind: "code",
    payload: {
      ruleId: "R004",
      ruleName: "AI bots not named in robots.txt",
      files: [{ path: "robots.txt", content: "User-agent: GPTBot\nAllow: /\n" }],
    },
  };
  return { github, vercel, connector, change };
}

siteConnectorContract("GitHub + Vercel (mock platform)", async () => {
  const h = await harness();
  return {
    connector: h.connector,
    change: h.change,
    path: "/robots.txt",
    marker: "User-agent: GPTBot",
    liveOrigin: h.vercel.productionOrigin,
    readLive: async (path) => (await fetch(new URL(path, h.vercel.productionOrigin))).text(),
    cleanup: () => h.vercel.close(),
  };
});

describe("GitHub + Vercel connector", () => {
  it("names branches as the spec says", () => {
    expect(
      fixBranchName("R004", "Add a robots.txt that welcomes AI crawlers", new Date("2026-11-28T10:00:00Z")),
    ).toBe("autopilot/r004-add-a-robots-txt-that-20261128");
  });

  it("opens a pull request with the plain English template and the preview link", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(h.change);
      const pr = h.github.prs.get(Number(preview.draftRef))!;
      expect(pr.title).toBe("Fix: Add a robots.txt that welcomes AI crawlers");
      expect(pr.head).toMatch(/^autopilot\/r004-/);
      expect(pr.body).toContain("**Rule:** R004");
      expect(pr.body).toContain("Green, automatic");
      expect(pr.body).toContain(`Preview: ${preview.previewUrl}`);
      expect(pr.body).toContain("`robots.txt`");
      expect(hasDashes(pr.body)).toBe(false);
      await h.connector.reportJudge(preview.draftRef, { after_words: 846, after_perf: 92, after_schema: 0 });
      expect(h.github.prs.get(pr.number)!.body).toMatch(/\| Bot readable words \| n\/a \| 846 \|/);
    } finally {
      await h.vercel.close();
    }
  });

  it("never bypasses branch protection", async () => {
    const h = await harness({ requiredReviews: 1 });
    try {
      const preview = await h.connector.applyChange(h.change);
      await expect(h.connector.publish(preview.draftRef)).rejects.toBeInstanceOf(MergeBlockedError);
      h.github.approveReview(Number(preview.draftRef));
      const live = await h.connector.publish(preview.draftRef);
      expect(JSON.parse(live.liveRef).pr).toBe(Number(preview.draftRef));
    } finally {
      await h.vercel.close();
    }
  });

  it("rolls back production instantly and opens a revert pull request", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(h.change);
      const live = await h.connector.publish(preview.draftRef);
      await h.connector.rollback(live.liveRef);
      const revert = [...h.github.prs.values()].find((p) => p.title.startsWith("Revert"));
      expect(revert?.state).toBe("open");
      expect(await (await fetch(new URL("/robots.txt", h.vercel.productionOrigin))).status).toBe(404);
    } finally {
      await h.vercel.close();
    }
  });

  it("renders every template slot", () => {
    const body = renderPrBody({ plain_title: "x" });
    expect(body).not.toMatch(/\{\w+\}/);
  });
});
