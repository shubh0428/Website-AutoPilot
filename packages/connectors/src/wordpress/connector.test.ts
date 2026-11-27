import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { siteConnectorContract } from "../contract.testkit";
import { WordPressConnector, wordpressAuthHeader, type WordPressPayload } from "./connector";
import { WordPressSandbox } from "./sandbox";

const MARKER = "Interior design studio in Oslo since 2009";

function change(payload: WordPressPayload): ChangeRequest {
  return {
    siteId: "s1",
    issueId: "i1",
    agent: "Scribe",
    tier: "green",
    titlePlain: "Say who the studio is on the About page",
    whyPlain: "The About page did not say what the studio does or where.",
    evidence: { urls: ["https://studionord.example/about/"], verified: true },
    kind: "content",
    payload,
  };
}

async function harness(fetchImpl?: typeof fetch) {
  const sandbox = new WordPressSandbox([
    { type: "page", slug: "about", title: "About", content: "<p>We design rooms.</p>", status: "publish" },
    { type: "post", slug: "hello", title: "Hello", content: "<p>First post.</p>", status: "publish" },
  ]);
  const origin = await sandbox.start();
  const connector = new WordPressConnector({
    siteUrl: origin,
    username: sandbox.username,
    applicationPassword: sandbox.applicationPassword,
    fetchImpl,
  });
  const readLive = async (path: string) => (await fetch(new URL(path, origin))).text();
  return { sandbox, origin, connector, readLive };
}

siteConnectorContract("WordPress (sandbox)", async () => {
  const h = await harness();
  return {
    connector: h.connector,
    change: change({
      action: "update",
      type: "page",
      slug: "about",
      content: `<p>${MARKER}.</p>`,
      seo: { title: "About Studio Nord", description: "Studio Nord designs homes in Oslo." },
    }),
    path: "/about/",
    marker: MARKER,
    liveOrigin: h.origin,
    readLive: h.readLive,
    cleanup: () => h.sandbox.close(),
  };
});

describe("WordPress connector", () => {
  it("signs every request with the application password and never touches users or comments", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const recording: typeof fetch = async (input, init) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
      return fetch(input, init);
    };
    const h = await harness(recording);
    try {
      const expected = `Basic ${Buffer.from(`${h.sandbox.username}:${h.sandbox.applicationPassword}`).toString("base64")}`;
      expect(wordpressAuthHeader(h.sandbox.username, h.sandbox.applicationPassword)).toBe(expected);
      expect((await h.connector.healthCheck()).ok).toBe(true);
      const draft = await h.connector.applyChange(
        change({ action: "update", type: "page", slug: "about", title: "About us" }),
      );
      await h.connector.publish(draft.draftRef);
      const api = seen.filter((s) => s.url.includes("/wp-json/"));
      expect(api.length).toBeGreaterThan(3);
      expect(api.every((s) => s.auth === expected)).toBe(true);
      expect(api.some((s) => /\/(users|comments)\b/.test(s.url))).toBe(false);
    } finally {
      await h.sandbox.close();
    }
  });

  it("explains a wrong application password in plain English", async () => {
    const h = await harness();
    try {
      const bad = new WordPressConnector({
        siteUrl: h.origin,
        username: h.sandbox.username,
        applicationPassword: "wrong",
      });
      const health = await bad.healthCheck();
      expect(health.ok).toBe(false);
      expect(health.problems.join(" ")).toContain("Check the application password");
    } finally {
      await h.sandbox.close();
    }
  });

  it("restores the exact previous title, content and SEO fields on rollback", async () => {
    const h = await harness();
    try {
      const about = [...h.sandbox.items.values()].find((i) => i.slug === "about")!;
      h.sandbox.seo.set(about.id, {
        title: "Old SEO title",
        description: "Owner wrote this.",
        schema: { "@type": "AboutPage" },
      });
      const draft = await h.connector.applyChange(
        change({
          action: "update",
          type: "page",
          id: about.id,
          title: "About Studio Nord",
          content: "<p>New copy.</p>",
          seo: {
            title: "New SEO title",
            schema: { "@context": "https://schema.org", "@type": "Organization", name: "Studio Nord" },
          },
        }),
      );
      // Pending change lives in the plugin; core still holds the live copy.
      expect(about.content).toBe("<p>We design rooms.</p>");
      const live = await h.connector.publish(draft.draftRef);
      expect(live.url).toBe(`${h.origin}/about/`);
      const after = await h.readLive("/about/");
      expect(after).toContain("New copy.");
      expect(after).toContain("<title>New SEO title</title>");
      expect(after).toContain('"@type":"Organization"');
      expect(after).toContain("Owner wrote this.");

      await h.connector.rollback(live.liveRef);
      expect(about.title).toBe("About");
      expect(about.content).toBe("<p>We design rooms.</p>");
      expect(h.sandbox.seo.get(about.id)).toEqual({
        title: "Old SEO title",
        description: "Owner wrote this.",
        schema: { "@type": "AboutPage" },
      });
      expect(h.sandbox.log.map((l) => l.action)).toEqual(["draft_create", "draft_apply", "seo_update"]);
    } finally {
      await h.sandbox.close();
    }
  });

  it("creates new posts as drafts with a working preview and unpublishes on rollback", async () => {
    const h = await harness();
    try {
      const draft = await h.connector.applyChange(
        change({
          action: "create_post",
          title: "Choosing oak floors",
          content: "<p>Oak lasts.</p>",
          seo: { description: "How to pick oak." },
        }),
      );
      expect(h.sandbox.items.get(JSON.parse(draft.draftRef).id)?.status).toBe("draft");
      expect(await h.readLive("/choosing-oak-floors/")).not.toContain("Oak lasts.");
      expect(await (await fetch(draft.previewUrl!)).text()).toContain("Oak lasts.");
      const live = await h.connector.publish(draft.draftRef);
      expect(live.url).toBe(`${h.origin}/choosing-oak-floors/`);
      expect(await h.readLive("/choosing-oak-floors/")).toContain("How to pick oak.");
      await h.connector.rollback(live.liveRef);
      expect(await h.readLive("/choosing-oak-floors/")).not.toContain("Oak lasts.");
      expect(h.sandbox.items.get(JSON.parse(draft.draftRef).id)?.status).toBe("draft");
    } finally {
      await h.sandbox.close();
    }
  });

  it("adds redirects inactive, turns them on at publish and removes them on rollback", async () => {
    const h = await harness();
    try {
      const draft = await h.connector.applyChange(
        change({ action: "redirects", redirects: [{ from: "/old-about/", to: "/about/" }] }),
      );
      expect((await fetch(new URL("/old-about/", h.origin), { redirect: "manual" })).status).toBe(404);
      const live = await h.connector.publish(draft.draftRef);
      const res = await fetch(new URL("/old-about/", h.origin), { redirect: "manual" });
      expect(res.status).toBe(301);
      expect(res.headers.get("location")).toBe(`${h.origin}/about/`);
      await expect(
        h.connector.applyChange(
          change({ action: "redirects", redirects: [{ from: "/old-about/", to: "/" }] }),
        ),
      ).rejects.toThrow("already exists");
      await h.connector.rollback(live.liveRef);
      expect(h.sandbox.redirects).toEqual([]);
    } finally {
      await h.sandbox.close();
    }
  });
});
