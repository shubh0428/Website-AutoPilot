// Database connector for a site (spec section 11): connection string from Vault, only tables the client
// confirmed as content, snapshots in the client-snapshots bucket, every batch logged in db_write_batches.
import type { Db, Storage } from "@autopilot/core";
import { DatabaseConnector, type ContentTableConfig, type SnapshotStore } from "@autopilot/connectors";
import { NotConnectedError } from "./platform";

export class DatabaseNotReadyError extends NotConnectedError {
  constructor(message: string) {
    super("database", message);
  }
}

export function snapshotStore(
  db: Db,
  storage: Storage,
  siteId: string,
  fixId: () => string | null,
): SnapshotStore {
  return {
    async save(batchId, rows) {
      const path = `${siteId}/${batchId}.json`;
      await storage.put("client-snapshots", path, JSON.stringify(rows), "application/json");
      return `client-snapshots/${path}`;
    },
    async record(b) {
      await db.from("db_write_batches").insert({
        site_id: siteId,
        fix_id: fixId(),
        table_name: b.table,
        snapshot_path: b.snapshotPath,
        rows_affected: b.rowsAffected,
      });
    },
  };
}

export async function databaseConnectorFor(
  db: Db,
  storage: Storage,
  siteId: string,
  fixId: () => string | null,
): Promise<{ connector: DatabaseConnector; tables: ContentTableConfig[] }> {
  const { data: conn } = await db
    .from("connections")
    .select("status, meta, vault_secret_id")
    .eq("site_id", siteId)
    .eq("type", "database")
    .maybeSingle();
  if (!conn || conn.status !== "connected" || !conn.vault_secret_id)
    throw new DatabaseNotReadyError("Connect your content database so Scribe can publish posts");
  const { data: url } = await db.rpc("read_secret", { _id: conn.vault_secret_id });
  if (typeof url !== "string" || !url)
    throw new DatabaseNotReadyError("The database connection string is missing from the vault");
  // Only tables the client confirmed as content (map first, write later).
  const { data: map } = await db
    .from("db_table_map")
    .select("table_name, label, confirmed, meta")
    .eq("site_id", siteId)
    .eq("label", "content")
    .eq("confirmed", true);
  const tables: ContentTableConfig[] = (map ?? [])
    .map((m) => ({ table: m.table_name, ...(m.meta as Omit<ContentTableConfig, "table">) }))
    .filter((t) => t.key && t.publishColumn);
  if (!tables.length)
    throw new DatabaseNotReadyError(
      "Confirm at least one content table (with its publish column) in Connections",
    );
  const meta = conn.meta as { deploy_hook_url?: string; live_origin?: string };
  return {
    connector: new DatabaseConnector({
      connectionString: url,
      tables,
      snapshots: snapshotStore(db, storage, siteId, fixId),
      deployHookUrl: meta.deploy_hook_url,
      liveOrigin: meta.live_origin,
    }),
    tables,
  };
}
