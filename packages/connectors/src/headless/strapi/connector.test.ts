import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { siteConnectorContract } from "../../contract.testkit";
import type { HeadlessChangePayload } from "../base";
import { StrapiConnector, strapiEntry, strapiEntryPath, type StrapiVersion } from "./connector";
import { startStrapiSandbox } from "./sandbox";

const TOKEN = "strapi_test_token";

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

const DOC_ID = "calmdoc0000000000000001";

async function harness(version: StrapiVersion) {
  const sb = await startStrapiSandbox({
    token: TOKEN,
    version,
    seed: {
      articles: [
        {
          id: 1,
          documentId: DOC_ID,
          fields: {
            title: "How to plan a calm living room",
            slug: "calm-living-room",
            body: "Start with light.",
          },
        },
      ],
      customers: [],
    },
  });
  const connector = new StrapiConnector({
    token: TOKEN,
    apiBase: sb.apiBase,
    version,
    collections: ["articles"],
    rebuildHookUrl: sb.rebuildHookUrl,
    urlPattern: `${sb.origin}/blog/{slug}`,
  });
  const readLive = async (path: string) => (await fetch(new URL(path, sb.origin))).text();
  const id = version === 5 ? DOC_ID : "1";
  return { sb, connector, readLive, id, stored: () => sb.collections.get("articles")!.get(id)! };
}

for (const version of [5, 4] as const) {
  siteConnectorContract(`Strapi ${version} (sandbox REST API)`, async () => {
    const h = await harness(version);
    return {
      connector: h.connector,
      change: change({
        update: [
          {
            type: "articles",
            id: h.id,
            fields: { body: `Start with light. Most rooms take six weeks. Marker-st${version}` },
          },
        ],
      }),
      path: "/blog/calm-living-room",
      marker: `Marker-st${version}`,
      liveOrigin: h.sb.origin,
      readLive: h.readLive,
      cleanup: () => h.sb.close(),
    };
  });
}

describe("Strapi connector", () => {
  it("addresses entries by documentId in v5 and by id in v4", () => {
    expect(strapiEntryPath(5, "articles", DOC_ID, "draft")).toBe(`/api/articles/${DOC_ID}?status=draft`);
    expect(strapiEntryPath(5, "articles", DOC_ID, "published")).toBe(`/api/articles/${DOC_ID}`);
    expect(strapiEntryPath(4, "articles", "1", "draft")).toBe("/api/articles/1?publicationState=preview");
    expect(strapiEntry(4, { id: 1, attributes: { title: "T" } })).toEqual({
      id: "1",
      fields: { title: "T" },
    });
    expect(strapiEntry(5, { id: 3, documentId: DOC_ID, title: "T" }).id).toBe(DOC_ID);
  });

  it("v5 writes only the draft, and rollback publishes the snapshotted values", async () => {
    const h = await harness(5);
    try {
      const preview = await h.connector.applyChange(
        change({
          update: [{ type: "articles", id: DOC_ID, fields: { title: "Calm living rooms in six weeks" } }],
        }),
      );
      expect(h.stored().draft.title).toBe("Calm living rooms in six weeks");
      expect(h.stored().published!.title).toBe("How to plan a calm living room");
      const live = await h.connector.publish(preview.draftRef);
      expect(live.url).toBe(`${h.sb.origin}/blog/calm-living-room`);
      expect(h.stored().published!.title).toBe("Calm living rooms in six weeks");
      await h.connector.rollback(live.liveRef);
      expect(h.stored().published!.title).toBe("How to plan a calm living room");
      expect(h.stored().draft.title).toBe("How to plan a calm living room");
      expect(h.sb.rebuilds).toBe(2);
    } finally {
      await h.sb.close();
    }
  });

  it("v5 refuses entries with someone else's unpublished draft", async () => {
    const h = await harness(5);
    try {
      h.stored().draft.body = "Editor is mid change";
      await expect(
        h.connector.applyChange(
          change({ update: [{ type: "articles", id: DOC_ID, fields: { title: "x" } }] }),
        ),
      ).rejects.toThrow(/unpublished edits/);
    } finally {
      await h.sb.close();
    }
  });

  it("v4 holds the change until publish and refuses if the entry changed in between", async () => {
    const h = await harness(4);
    try {
      const before = h.stored().draftUpdatedAt;
      const preview = await h.connector.applyChange(
        change({ update: [{ type: "articles", id: "1", fields: { body: "New body" } }] }),
      );
      expect(h.stored().draftUpdatedAt).toBe(before);
      expect(h.stored().draft.body).toBe("Start with light.");
      await fetch(`${h.sb.apiBase}/api/articles/1`, {
        method: "PUT",
        headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ data: { title: "Editor title" } }),
      });
      await expect(h.connector.publish(preview.draftRef)).rejects.toThrow(/edited after/);
      expect(h.stored().draft.body).toBe("Start with light.");
    } finally {
      await h.sb.close();
    }
  });

  for (const version of [5, 4] as const) {
    it(`v${version} creates draft entries, publishes them, and rollback takes them off the site`, async () => {
      const h = await harness(version);
      try {
        const preview = await h.connector.applyChange(
          change({
            create: [
              {
                type: "articles",
                fields: { title: "Choosing paint", slug: "choosing-paint", body: "Test swatches first." },
              },
            ],
          }),
        );
        const created = [...h.sb.collections.get("articles")!.values()].find(
          (d) => d.draft.slug === "choosing-paint",
        )!;
        expect(created.publishedAt).toBeNull();
        const live = await h.connector.publish(preview.draftRef);
        expect(live.url).toBe(`${h.sb.origin}/blog/choosing-paint`);
        expect(await h.readLive("/blog/choosing-paint")).toContain("Test swatches first.");
        await h.connector.rollback(live.liveRef);
        expect(await h.readLive("/blog/choosing-paint")).toContain("Not found");
      } finally {
        await h.sb.close();
      }
    });
  }

  it("writes only to confirmed content collections", async () => {
    const h = await harness(5);
    try {
      await expect(
        h.connector.applyChange(change({ create: [{ type: "customers", fields: { name: "x" } }] })),
      ).rejects.toThrow(/user data/);
      await expect(
        h.connector.applyChange(change({ create: [{ type: "recipes", fields: { name: "x" } }] })),
      ).rejects.toThrow(/not confirmed/);
      await expect(
        h.connector.applyChange(change({ update: [{ id: DOC_ID, fields: { title: "x" } }] })),
      ).rejects.toThrow(/collection/);
    } finally {
      await h.sb.close();
    }
  });
});
