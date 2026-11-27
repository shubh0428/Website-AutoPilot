import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { siteConnectorContract } from "../../contract.testkit";
import type { HeadlessChangePayload } from "../base";
import { ContentfulConnector, contentfulEntryStatus, contentfulVersionHeaders } from "./connector";
import { startContentfulSandbox } from "./sandbox";

const TOKEN = "CFPAT-test-token";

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
  const sb = await startContentfulSandbox({
    token: TOKEN,
    spaceId: "space1",
    seed: [
      {
        id: "entryCalm",
        contentType: "blogPost",
        fields: {
          title: { "en-US": "How to plan a calm living room" },
          slug: { "en-US": "calm-living-room" },
          body: { "en-US": "Start with light." },
        },
      },
    ],
  });
  const connector = new ContentfulConnector({
    token: TOKEN,
    spaceId: "space1",
    apiBase: sb.apiBase,
    rebuildHookUrl: sb.rebuildHookUrl,
    urlPattern: `${sb.origin}/blog/{slug}`,
  });
  const readLive = async (path: string) => (await fetch(new URL(path, sb.origin))).text();
  return { sb, connector, readLive };
}

siteConnectorContract("Contentful (sandbox Content Management API)", async () => {
  const h = await harness();
  return {
    connector: h.connector,
    change: change({
      update: [
        { id: "entryCalm", fields: { body: "Start with light. Most rooms take six weeks. Marker-cf3" } },
      ],
    }),
    path: "/blog/calm-living-room",
    marker: "Marker-cf3",
    liveOrigin: h.sb.origin,
    readLive: h.readLive,
    cleanup: () => h.sb.close(),
  };
});

describe("Contentful connector", () => {
  it("builds version headers and reads entry status the way Contentful does", () => {
    expect(contentfulVersionHeaders(7)).toEqual({
      "content-type": "application/vnd.contentful.management.v1+json",
      "x-contentful-version": "7",
    });
    expect(contentfulVersionHeaders(1, "blogPost")["x-contentful-content-type"]).toBe("blogPost");
    expect(contentfulEntryStatus({ version: 1 })).toBe("draft");
    expect(contentfulEntryStatus({ version: 5, publishedVersion: 4 })).toBe("published");
    expect(contentfulEntryStatus({ version: 6, publishedVersion: 4 })).toBe("changed");
  });

  it("sends the version it read on every write, and rollback republishes the snapshotted version", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(
        change({ update: [{ id: "entryCalm", fields: { body: "New body" } }] }),
      );
      const live = await h.connector.publish(preview.draftRef);
      expect(live.url).toBe(`${h.sb.origin}/blog/calm-living-room`);
      await h.connector.rollback(live.liveRef);
      expect(h.sb.writes).toEqual([
        { method: "PUT", path: "/entries/entryCalm", version: "2" },
        { method: "PUT", path: "/entries/entryCalm/published", version: "3" },
        { method: "PUT", path: "/entries/entryCalm", version: "4" },
        { method: "PUT", path: "/entries/entryCalm/published", version: "5" },
      ]);
      const stored = h.sb.entries.get("entryCalm")!;
      expect(stored.publishedFields!.body).toEqual({ "en-US": "Start with light." });
      expect(stored.entry.fields.title).toEqual({ "en-US": "How to plan a calm living room" });
      expect(h.sb.rebuilds).toBe(2);
    } finally {
      await h.sb.close();
    }
  });

  it("does not publish when someone edits the entry after the draft", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(
        change({ update: [{ id: "entryCalm", fields: { body: "New body" } }] }),
      );
      const e = h.sb.entries.get("entryCalm")!.entry;
      const res = await fetch(`${h.sb.apiBase}/spaces/space1/environments/master/entries/entryCalm`, {
        method: "PUT",
        headers: { authorization: `Bearer ${TOKEN}`, ...contentfulVersionHeaders(e.sys.version) },
        body: JSON.stringify({ fields: { ...e.fields, title: { "en-US": "Editor title" } } }),
      });
      expect(res.status).toBe(200);
      await expect(h.connector.publish(preview.draftRef)).rejects.toThrow(
        /edited after Autopilot Core drafted it/,
      );
      expect(await h.readLive("/blog/calm-living-room")).toContain("Start with light.");
    } finally {
      await h.sb.close();
    }
  });

  it("turns a stale version into a plain English conflict", async () => {
    const h = await harness();
    try {
      const res = await fetch(`${h.sb.apiBase}/spaces/space1/environments/master/entries/entryCalm`, {
        method: "PUT",
        headers: { authorization: `Bearer ${TOKEN}`, ...contentfulVersionHeaders(1) },
        body: JSON.stringify({ fields: {} }),
      });
      expect(res.status).toBe(409);
      expect(((await res.json()) as { sys: { id: string } }).sys.id).toBe("VersionMismatch");
      // Entry with pending edits: the connector refuses before writing anything.
      h.sb.entries.get("entryCalm")!.entry.sys.version = 9;
      await expect(
        h.connector.applyChange(change({ update: [{ id: "entryCalm", fields: { body: "x" } }] })),
      ).rejects.toThrow(/unpublished edits/);
      expect(h.sb.writes.filter((w) => w.method === "PUT")).toHaveLength(1);
    } finally {
      await h.sb.close();
    }
  });

  it("creates draft entries, publishes them, and rollback unpublishes without deleting", async () => {
    const h = await harness();
    try {
      const preview = await h.connector.applyChange(
        change({
          create: [
            {
              type: "blogPost",
              fields: { title: "Choosing paint", slug: "choosing-paint", body: "Test swatches first." },
            },
          ],
        }),
      );
      expect(await h.readLive("/blog/choosing-paint")).toContain("Not found");
      const live = await h.connector.publish(preview.draftRef);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Test swatches first.");
      await h.connector.rollback(live.liveRef);
      expect(await h.readLive("/blog/choosing-paint")).toContain("Not found");
      expect(h.sb.entries.size).toBe(2);
    } finally {
      await h.sb.close();
    }
  });
});
