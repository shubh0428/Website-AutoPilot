import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { siteConnectorContract } from "../contract.testkit";
import { WebflowConnector, type WebflowChangePayload } from "./connector";
import { startWebflowSandbox } from "./sandbox";

const TOKEN = "wf_test_token_123";

function change(payload: WebflowChangePayload): ChangeRequest {
  return {
    siteId: "s1",
    issueId: "i1",
    agent: "Scribe",
    tier: "green",
    titlePlain: "Answer the question buyers ask first",
    whyPlain: "The post never says how long a project takes.",
    evidence: { urls: ["https://studionord.example/blog/calm-living-room"], verified: true },
    kind: "content",
    payload,
  };
}

async function harness(extraCollections: Parameters<typeof startWebflowSandbox>[0]["collections"] = []) {
  const sb = await startWebflowSandbox({
    token: TOKEN,
    siteId: "site_1",
    pages: [
      {
        id: "page_home",
        slug: "",
        title: "Home",
        body: "<h1>Studio Nord</h1>",
        seo: { title: "Studio Nord", description: "Interior design in Leeds" },
      },
      {
        id: "page_about",
        slug: "about",
        title: "About",
        body: "<h1>About</h1>",
        seo: { title: "About Studio Nord", description: "Who we are" },
      },
    ],
    collections: [
      {
        id: "col_blog",
        slug: "blog",
        displayName: "Blog Posts",
        singularName: "Blog Post",
        items: [
          {
            id: "item_calm",
            fieldData: {
              name: "How to plan a calm living room",
              slug: "calm-living-room",
              "post-body": "<p>Start with light.</p>",
            },
          },
        ],
      },
      ...extraCollections,
    ],
  });
  const connector = new WebflowConnector({
    token: TOKEN,
    siteId: "site_1",
    liveOrigin: sb.origin,
    apiBase: sb.apiBase,
  });
  const readLive = async (path: string) => (await fetch(new URL(path, sb.origin))).text();
  const api = (path: string, method: string, body: unknown) =>
    fetch(`${sb.apiBase}${path}`, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { sb, connector, readLive, api };
}

siteConnectorContract("Webflow (sandbox Data API v2)", async () => {
  const h = await harness();
  return {
    connector: h.connector,
    change: change({
      items: [
        {
          collectionId: "col_blog",
          itemId: "item_calm",
          fieldData: { "post-body": "<p>Start with light. Most rooms take six weeks. Marker-wf7</p>" },
        },
      ],
    }),
    path: "/blog/calm-living-room",
    marker: "Marker-wf7",
    liveOrigin: h.sb.origin,
    readLive: h.readLive,
    cleanup: () => h.sb.close(),
  };
});

describe("Webflow connector", () => {
  it("stages page SEO, goes live only on site publish, and rollback republishes the previous SEO", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(
        change({ pages: [{ pageId: "page_about", seo: { title: "About our Leeds interior studio" } }] }),
      );
      expect(await h.readLive("/about")).toContain("<title>About Studio Nord</title>");
      expect(h.sb.pages.get("page_about")!.staged.title).toBe("About our Leeds interior studio");
      const live = await h.connector.publish(preview.draftRef);
      expect(live.url).toBe(`${h.sb.origin}/about`);
      expect(h.sb.sitePublishes).toBe(1);
      const page = await h.readLive("/about");
      expect(page).toContain("<title>About our Leeds interior studio</title>");
      expect(page).toContain('content="Who we are"');
      await h.connector.rollback(live.liveRef);
      expect(h.sb.sitePublishes).toBe(2);
      expect(await h.readLive("/about")).toContain("<title>About Studio Nord</title>");
    } finally {
      await h.sb.close();
    }
  });

  it("stages new items as drafts that a site publish does not release, and rollback unpublishes them", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(
        change({
          newItems: [
            {
              collectionId: "col_blog",
              fieldData: {
                name: "Choosing paint",
                slug: "choosing-paint",
                "post-body": "<p>Test swatches first.</p>",
              },
            },
          ],
        }),
      );
      const [created] = [...h.sb.collections.get("col_blog")!.staged.values()].filter(
        (i) => i.fieldData.slug === "choosing-paint",
      );
      expect(created!.isDraft).toBe(true);
      expect(
        (await h.api("/sites/site_1/publish", "POST", { customDomains: [], publishToWebflowSubdomain: true }))
          .status,
      ).toBe(202);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Not found");
      const live = await h.connector.publish(preview.draftRef);
      expect(live.url).toBe(`${h.sb.origin}/blog/choosing-paint`);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Test swatches first.");
      await h.connector.rollback(live.liveRef);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Not found");
      expect(h.sb.collections.get("col_blog")!.staged.get(created!.id)!.isDraft).toBe(true);
    } finally {
      await h.sb.close();
    }
  });

  it("refuses items with someone else's unpublished edits and writes nothing", async () => {
    const h = await harness();
    try {
      await h.api("/collections/col_blog/items/item_calm", "PATCH", {
        fieldData: { name: "Half finished title" },
      });
      await expect(
        h.connector.applyChange(
          change({
            items: [
              { collectionId: "col_blog", itemId: "item_calm", fieldData: { "post-body": "<p>new</p>" } },
            ],
          }),
        ),
      ).rejects.toThrow(/unpublished edits/);
      expect(h.sb.collections.get("col_blog")!.staged.get("item_calm")!.fieldData["post-body"]).toBe(
        "<p>Start with light.</p>",
      );
    } finally {
      await h.sb.close();
    }
  });

  it("refuses collections that hold people data", async () => {
    const h = await harness([
      {
        id: "col_people",
        slug: "customers",
        displayName: "Customers",
        singularName: "Customer",
        items: [{ id: "item_p", fieldData: { name: "A", slug: "a" } }],
      },
    ]);
    try {
      await expect(
        h.connector.applyChange(
          change({ items: [{ collectionId: "col_people", itemId: "item_p", fieldData: { name: "B" } }] }),
        ),
      ).rejects.toThrow(/user data/);
    } finally {
      await h.sb.close();
    }
  });

  it("reports a rejected token in plain English without echoing it", async () => {
    const h = await harness();
    try {
      const bad = new WebflowConnector({
        token: "wrong_secret_token",
        siteId: "site_1",
        liveOrigin: h.sb.origin,
        apiBase: h.sb.apiBase,
      });
      const health = await bad.healthCheck();
      expect(health.ok).toBe(false);
      expect(health.problems[0]).toMatch(/Webflow rejected the API token/);
      expect(health.problems.join(" ")).not.toContain("wrong_secret_token");
    } finally {
      await h.sb.close();
    }
  });
});
