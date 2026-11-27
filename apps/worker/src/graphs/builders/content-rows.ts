// Reads single rows from the client's confirmed CONTENT tables (T03: a new product, listing or project row),
// with the same scoped connection string the database connector uses. Any other table is refused, so user,
// lead and payment tables are never read.
import pg from "pg";
import type { Db } from "@autopilot/core";
import type { ContentTableConfig } from "@autopilot/connectors";
import { DatabaseNotReadyError } from "../../ship/db-platform";

const ident = (s: string) =>
  s
    .split(".")
    .map((p) => `"${p.replace(/"/g, '""')}"`)
    .join(".");

export class ContentRowReader {
  constructor(
    private readonly connectionString: string,
    readonly tables: ContentTableConfig[],
  ) {}

  table(name: string): ContentTableConfig | undefined {
    return this.tables.find((t) => t.table === name);
  }

  /** One row by primary key from a confirmed content table; throws for any other table. */
  readRow(table: string, key: unknown): Promise<Record<string, unknown> | null> {
    return this.readBy(table, this.table(table)?.key ?? "", key);
  }

  /** One row where `column` equals `value`, from a confirmed content table only. */
  async readBy(table: string, column: string, value: unknown): Promise<Record<string, unknown> | null> {
    const t = this.table(table);
    if (!t)
      throw new DatabaseNotReadyError(
        `${table} is not a confirmed content table, so Architect will not read it`,
      );
    const c = new pg.Client({ connectionString: this.connectionString });
    await c.connect();
    try {
      const r = await c.query(`select * from ${ident(t.table)} where ${ident(column)} = $1 limit 1`, [value]);
      return (r.rows[0] as Record<string, unknown> | undefined) ?? null;
    } finally {
      await c.end();
    }
  }
}

export async function contentRowReader(db: Db, siteId: string): Promise<ContentRowReader> {
  const { data: conn } = await db
    .from("connections")
    .select("status, vault_secret_id")
    .eq("site_id", siteId)
    .eq("type", "database")
    .maybeSingle();
  if (!conn || conn.status !== "connected" || !conn.vault_secret_id)
    throw new DatabaseNotReadyError("Connect your content database so Architect can build pages from it");
  const { data: url } = await db.rpc("read_secret", { _id: conn.vault_secret_id });
  if (typeof url !== "string" || !url)
    throw new DatabaseNotReadyError("The database connection string is missing from the vault");
  const { data: map } = await db
    .from("db_table_map")
    .select("table_name, meta")
    .eq("site_id", siteId)
    .eq("label", "content")
    .eq("confirmed", true);
  const tables: ContentTableConfig[] = (map ?? [])
    .map((m) => ({ table: m.table_name as string, ...(m.meta as Omit<ContentTableConfig, "table">) }))
    .filter((t) => t.key && t.publishColumn);
  if (!tables.length)
    throw new DatabaseNotReadyError(
      "Confirm at least one content table (with its publish column) in Connections",
    );
  return new ContentRowReader(url, tables);
}
