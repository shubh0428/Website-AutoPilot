import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { siteConnectorContract } from "../../contract.testkit";
import type { HeadlessChangePayload } from "../base";
import { SanityConnector, sanityDraftId, sanityPublishedId } from "./connector";
import { startSanitySandbox } from "./sandbox";

const TOKEN = "sk_sanity_test_token";

function change(payload: HeadlessChangePayload): ChangeRequest {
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

async function harness() {
  const sb = await startSanitySandbox({
    token: TOKEN,
    dataset: "production",
    seed: [
      {
        _id: "post-calm",
        _type: "post",
        title: "How to plan a calm living room",
        slug: { _type: "slug", current: "calm-living-room" },
        body: "Start with light.",
      },
      { _id: "customer-1", _type: "customer", title: "Private" },
    ],
  });
  const connector = new SanityConnector({
    token: TOKEN,
    projectId: "abc123",
    dataset: "production",
    apiBase: sb.apiBase,
    rebuildHookUrl: sb.rebuildHookUrl,
    urlPattern: `${sb.origin}/blog/{slug}`,
  });
  const readLive = async (path: string) => (await fetch(new URL(path, sb.origin))).text();
  return { sb, connector, readLive };
}

siteConnectorContract("Sanity (sandbox HTTP API)", async () => {
  const h = await harness();
  return {
    connector: h.connector,
    change: change({
      update: [
        { id: "post-calm", fields: { body: "Start with light. Most rooms take six weeks. Marker-s4n1" } },
      ],
    }),
    path: "/blog/calm-living-room",
    marker: "Marker-s4n1",
    liveOrigin: h.sb.origin,
    readLive: h.readLive,
    cleanup: () => h.sb.close(),
  };
});

describe("Sanity connector", () => {
  it("maps draft and published ids", () => {
    expect(sanityPublishedId("drafts.post-calm")).toBe("post-calm");
    expect(sanityPublishedId("post-calm")).toBe("post-calm");
    expect(sanityDraftId("post-calm")).toBe("drafts.post-calm");
    expect(sanityDraftId("drafts.post-calm")).toBe("drafts.post-calm");
    expect(() => sanityPublishedId("versions.r1.post-calm")).toThrow(/content release/);
  });

  it("accepts a draft id, writes only the draft, and publish replaces the published document", async () => {
    const h = await harness();
    try {
      const publishedRev = h.sb.docs.get("post-calm")!._rev;
      const preview = await h.connector.applyChange(
        change({ update: [{ id: "drafts.post-calm", fields: { body: "Updated body" } }] }),
      );
      expect(h.sb.docs.get("drafts.post-calm")!.body).toBe("Updated body");
      expect(h.sb.docs.get("post-calm")!._rev).toBe(publishedRev);
      const live = await h.connector.publish(preview.draftRef);
      expect(live.url).toBe(`${h.sb.origin}/blog/calm-living-room`);
      expect(h.sb.docs.has("drafts.post-calm")).toBe(false);
      expect(h.sb.docs.get("post-calm")!.body).toBe("Updated body");
      await h.connector.rollback(live.liveRef);
      expect(h.sb.docs.get("post-calm")!.body).toBe("Start with light.");
      expect(h.sb.rebuilds).toBe(2);
    } finally {
      await h.sb.close();
    }
  });

  it("refuses documents with someone else's draft", async () => {
    const h = await harness();
    try {
      h.sb.docs.set("drafts.post-calm", {
        ...h.sb.docs.get("post-calm")!,
        _id: "drafts.post-calm",
        body: "Editor is mid change",
      });
      await expect(
        h.connector.applyChange(change({ update: [{ id: "post-calm", fields: { body: "x" } }] })),
      ).rejects.toThrow(/unpublished edits/);
      expect(h.sb.docs.get("drafts.post-calm")!.body).toBe("Editor is mid change");
    } finally {
      await h.sb.close();
    }
  });

  it("creates new documents as drafts, publishes them, and rollback turns them back into drafts", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(
        change({
          create: [
            {
              type: "post",
              fields: {
                title: "Choosing paint",
                slug: { _type: "slug", current: "choosing-paint" },
                body: "Test swatches first.",
              },
            },
          ],
        }),
      );
      const draftIds = [...h.sb.docs.keys()].filter((id) => id.startsWith("drafts."));
      expect(draftIds).toHaveLength(1);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Not found");
      const live = await h.connector.publish(preview.draftRef);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Test swatches first.");
      await h.connector.rollback(live.liveRef);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Not found");
      expect(h.sb.docs.has(draftIds[0]!)).toBe(true);
      expect(h.sb.docs.has(sanityPublishedId(draftIds[0]!))).toBe(false);
    } finally {
      await h.sb.close();
    }
  });

  it("refuses people data types and system fields", async () => {
    const h = await harness();
    try {
      await expect(
        h.connector.applyChange(change({ update: [{ id: "customer-1", fields: { title: "x" } }] })),
      ).rejects.toThrow(/user data/);
      await expect(
        h.connector.applyChange(change({ update: [{ id: "post-calm", fields: { _type: "page" } }] })),
      ).rejects.toThrow(/system fields/);
      expect([...h.sb.docs.keys()].some((id) => id.startsWith("drafts."))).toBe(false);
    } finally {
      await h.sb.close();
    }
  });
});
