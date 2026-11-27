// Database connector against a sandbox schema in the LOCAL Postgres: shared SiteConnector contract,
// least privilege role, snapshots and the "never touch user or lead tables" rule.
import { describe, expect, it } from "vitest";
import pg from "pg";
import type { ChangeRequest } from "@autopilot/core";
import { DatabaseConnector, WriteBlockedError, classifyTable } from "@autopilot/connectors";
import { siteConnectorContract } from "../../packages/connectors/src/contract.testkit";
import { startDbSite } from "../../scripts/db-site";

const snapshots = () => {
  const saved: { batchId: string; rows: unknown }[] = [];
  const records: unknown[] = [];
  return {
    saved,
    records,
    store: {
      save: async (batchId: string, rows: unknown) => (
        saved.push({ batchId, rows }),
        `client-snapshots/test/${batchId}.json`
      ),
      record: async (b: unknown) => void records.push(b),
    },
  };
};

function change(schema: string, slug: string, table = `${schema}.posts`): ChangeRequest {
  return {
    siteId: "s",
    issueId: "i",
    agent: "Scribe",
    tier: "amber",
    titlePlain: "Publish a guide",
    whyPlain: "Buyers ask this question.",
    evidence: { urls: [], verified: true },
    kind: "db_rows",
    payload: {
      table,
      insert: [{ slug, title: "How to plan a calm living room", body: "Step one: light. Marker-7f3a." }],
    },
  };
}

siteConnectorContract("Database (sandbox Postgres)", async () => {
  const site = await startDbSite(process.env.SUPABASE_DB_URL!);
  const s = snapshots();
  const connector = new DatabaseConnector({
    connectionString: site.contentUrl,
    tables: [
      {
        table: `${site.schema}.posts`,
        key: "id",
        publishColumn: "published",
        slugColumn: "slug",
        urlPattern: `${site.origin}/blog/{slug}`,
      },
    ],
    snapshots: s.store,
    liveOrigin: site.origin,
  });
  return {
    connector,
    change: change(site.schema, "calm-living-room"),
    path: "/blog/calm-living-room",
    marker: "Marker-7f3a",
    liveOrigin: site.origin,
    readLive: async (p) => (await fetch(new URL(p, site.origin))).text(),
    cleanup: () => site.close(),
  };
});

describe("Database connector safety", () => {
  it("writes only to confirmed content tables and the role cannot read leads", async () => {
    const site = await startDbSite(process.env.SUPABASE_DB_URL!);
    try {
      const s = snapshots();
      const connector = new DatabaseConnector({
        connectionString: site.contentUrl,
        tables: [{ table: `${site.schema}.posts`, key: "id", publishColumn: "published" }],
        snapshots: s.store,
      });
      await expect(
        connector.applyChange(change(site.schema, "x", `${site.schema}.leads`)),
      ).rejects.toBeInstanceOf(WriteBlockedError);
      const asRole = new pg.Client({ connectionString: site.contentUrl });
      await asRole.connect();
      await expect(asRole.query(`select * from ${site.schema}.leads`)).rejects.toThrow(/permission denied/);
      await expect(asRole.query(`delete from ${site.schema}.posts`)).rejects.toThrow(/permission denied/);
      await asRole.end();

      // Map first: the table map comes from names only.
      const tables = await DatabaseConnector.describe(site.adminUrl, [site.schema]);
      expect(Object.fromEntries(tables.map((t) => [t.name, classifyTable(t).label]))).toEqual({
        leads: "lead",
        posts: "content",
        users: "user",
      });

      // Update path snapshots the row first, rollback restores it.
      const upd = await connector.applyChange({
        ...change(site.schema, "welcome"),
        payload: { table: `${site.schema}.posts`, update: [{ key: 1, set: { title: "Changed title" } }] },
      });
      expect(s.saved[0]!.rows).toMatchObject({
        before: [{ key: 1, before: { title: "Welcome to Studio Nord" } }],
      });
      expect(s.records).toHaveLength(1);
      await connector.rollback(upd.draftRef);
      const admin = new pg.Client({ connectionString: site.adminUrl });
      await admin.connect();
      const r = await admin.query(`select title from ${site.schema}.posts where id = 1`);
      await admin.end();
      expect(r.rows[0].title).toBe("Welcome to Studio Nord");
    } finally {
      await site.close();
    }
  });
});
