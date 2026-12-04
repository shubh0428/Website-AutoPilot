// Database connector (spec section 11): writes only to confirmed content tables, as draft rows first,
// with a snapshot before every write, then flips the publish flag and calls the site's deploy hook.
import pg from "pg";
import type { ChangeRequest, PreviewResult, PublishResult, SiteConnector } from "@autopilot/core";

export interface ContentTableConfig {
  table: string; // schema.name, must be labelled content and confirmed
  key: string; // primary key column
  publishColumn: string; // boolean column that makes a row public
  slugColumn?: string;
  urlPattern?: string; // e.g. "https://site.example/blog/{slug}"
  /**
   * What this table calls each part of a post. Every site names these differently, for example a body
   * column called "content" or "body", so a post is written with the names the table really has instead
   * of a fixed guess. Anything left out is simply not written.
   */
  columns?: {
    title?: string;
    description?: string;
    body?: string;
    jsonld?: string;
    imageUrl?: string;
    imageAlt?: string;
  };
}

export interface DbRowsPayload {
  table: string;
  insert?: Record<string, unknown>[];
  update?: { key: unknown; set: Record<string, unknown> }[];
}

export interface DbBatchRef {
  batchId: string;
  table: string;
  inserted: unknown[];
  updated: { key: unknown; before: Record<string, unknown> }[];
}

export interface SnapshotStore {
  /** Saves the rows a batch is about to touch; returns the storage path (client-snapshots bucket). */
  save(batchId: string, rows: unknown): Promise<string>;
  /** Records the batch in db_write_batches (who, what, when, why). */
  record(batch: {
    batchId: string;
    table: string;
    snapshotPath: string;
    rowsAffected: number;
  }): Promise<void>;
}

export interface DatabaseConnectorConfig {
  connectionString: string;
  tables: ContentTableConfig[]; // only confirmed content tables
  snapshots: SnapshotStore;
  deployHookUrl?: string;
  liveOrigin?: string;
  fetchImpl?: typeof fetch;
}

const ident = (s: string) =>
  s
    .split(".")
    .map((p) => `"${p.replace(/"/g, '""')}"`)
    .join(".");

export class WriteBlockedError extends Error {
  override name = "WriteBlockedError";
}

export class DatabaseConnector implements SiteConnector {
  readonly kind = "database";
  readonly capabilities = {
    readPage: true,
    changeCode: false,
    changeContent: true,
    changeDb: true,
    preview: false,
    rollback: true,
  };

  constructor(private readonly cfg: DatabaseConnectorConfig) {}

  private table(name: string): ContentTableConfig {
    const t = this.cfg.tables.find((x) => x.table === name);
    if (!t)
      throw new WriteBlockedError(
        `${name} is not a confirmed content table, so Autopilot Core will not write to it`,
      );
    return t;
  }

  private async withClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
    const c = new pg.Client({ connectionString: this.cfg.connectionString });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  }

  async healthCheck() {
    const problems: string[] = [];
    try {
      await this.withClient(async (c) => {
        for (const t of this.cfg.tables) await c.query(`select 1 from ${ident(t.table)} limit 1`);
      });
    } catch (e) {
      problems.push(`Database: ${(e as Error).message}`);
    }
    return { ok: problems.length === 0, problems };
  }

  async readPage(url: string) {
    const res = await (this.cfg.fetchImpl ?? fetch)(url);
    return { html: await res.text(), source: "http" as const };
  }

  /** Inserts draft rows (publish flag false) and updates existing rows after snapshotting them. */
  async applyChange(req: ChangeRequest): Promise<PreviewResult> {
    if (req.kind !== "db_rows") throw new Error(`The database connector cannot apply ${req.kind} changes`);
    const p = req.payload as DbRowsPayload;
    const t = this.table(p.table);
    const batchId = `batch_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const ref: DbBatchRef = { batchId, table: t.table, inserted: [], updated: [] };
    await this.withClient(async (c) => {
      await c.query("begin");
      try {
        for (const u of p.update ?? []) {
          const before = await c.query(`select * from ${ident(t.table)} where ${ident(t.key)} = $1`, [u.key]);
          if (before.rows[0])
            ref.updated.push({ key: u.key, before: before.rows[0] as Record<string, unknown> });
        }
        const snapshotPath = await this.cfg.snapshots.save(batchId, { table: t.table, before: ref.updated });
        for (const row of p.insert ?? []) {
          const draft = { ...row, [t.publishColumn]: false };
          const cols = Object.keys(draft);
          const r = await c.query(
            `insert into ${ident(t.table)} (${cols.map(ident).join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) returning ${ident(t.key)} as k`,
            cols.map((k) => draft[k]),
          );
          ref.inserted.push(r.rows[0]!.k);
        }
        for (const u of p.update ?? []) {
          const cols = Object.keys(u.set).filter((k) => k !== t.key);
          if (!cols.length) continue;
          await c.query(
            `update ${ident(t.table)} set ${cols.map((k, i) => `${ident(k)} = $${i + 2}`).join(", ")} where ${ident(t.key)} = $1`,
            [u.key, ...cols.map((k) => u.set[k])],
          );
        }
        await c.query("commit");
        await this.cfg.snapshots.record({
          batchId,
          table: t.table,
          snapshotPath,
          rowsAffected: ref.inserted.length + ref.updated.length,
        });
      } catch (e) {
        await c.query("rollback");
        throw e;
      }
    });
    return { draftRef: JSON.stringify(ref) };
  }

  async publish(draftRef: string): Promise<PublishResult> {
    const ref = JSON.parse(draftRef) as DbBatchRef;
    const t = this.table(ref.table);
    let slug: string | undefined;
    await this.withClient(async (c) => {
      if (ref.inserted.length) {
        const r = await c.query(
          `update ${ident(t.table)} set ${ident(t.publishColumn)} = true where ${ident(t.key)} = any($1) returning *`,
          [ref.inserted],
        );
        slug = t.slugColumn ? String(r.rows[0]?.[t.slugColumn] ?? "") : undefined;
      }
    });
    if (this.cfg.deployHookUrl) {
      const res = await (this.cfg.fetchImpl ?? fetch)(this.cfg.deployHookUrl, { method: "POST" });
      if (!res.ok) throw new Error(`The deploy hook answered ${res.status}`);
    }
    const url = slug && t.urlPattern ? t.urlPattern.replace("{slug}", slug) : this.cfg.liveOrigin;
    return { liveRef: draftRef, url };
  }

  /** Undo: unpublish the rows the batch inserted (never deletes data) and restore the snapshot of updated rows. */
  async rollback(liveRef: string): Promise<void> {
    const ref = JSON.parse(liveRef) as DbBatchRef;
    const t = this.table(ref.table);
    await this.withClient(async (c) => {
      await c.query("begin");
      try {
        if (ref.inserted.length)
          await c.query(
            `update ${ident(t.table)} set ${ident(t.publishColumn)} = false where ${ident(t.key)} = any($1)`,
            [ref.inserted],
          );
        for (const u of ref.updated) {
          const cols = Object.keys(u.before).filter((k) => k !== t.key);
          await c.query(
            `update ${ident(t.table)} set ${cols.map((k, i) => `${ident(k)} = $${i + 2}`).join(", ")} where ${ident(t.key)} = $1`,
            [u.key, ...cols.map((k) => u.before[k])],
          );
        }
        await c.query("commit");
      } catch (e) {
        await c.query("rollback");
        throw e;
      }
    });
    if (this.cfg.deployHookUrl)
      await (this.cfg.fetchImpl ?? fetch)(this.cfg.deployHookUrl, { method: "POST" });
  }

  /** Reads table and column names only (never rows) for the table map. */
  static async describe(
    connectionString: string,
    schemas = ["public"],
  ): Promise<{ schema: string; name: string; columns: string[] }[]> {
    const c = new pg.Client({ connectionString });
    await c.connect();
    try {
      const r = await c.query(
        `select table_schema, table_name, array_agg(column_name::text order by ordinal_position) as cols
         from information_schema.columns where table_schema = any($1) group by 1, 2 order by 1, 2`,
        [schemas],
      );
      return r.rows.map((x) => ({ schema: x.table_schema, name: x.table_name, columns: x.cols }));
    } finally {
      await c.end();
    }
  }
}
