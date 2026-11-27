// Edge mode for locked builders (spec sections 7, 8, 17): a Cloudflare Worker in front of the domain.
// Token from Vault (or CLOUDFLARE_API_TOKEN for our own test zone); ids and route from connections.meta.
import type { Db } from "@autopilot/core";
import { CloudflareClient, EdgeConnector } from "@autopilot/connectors";
import { NotConnectedError } from "./platform";

interface EdgeMeta {
  account_id?: string;
  zone_id?: string;
  kv_namespace_id?: string;
  route_pattern?: string;
  origin?: string;
  script_name?: string;
}

export async function edgeConnectorFor(db: Db, siteId: string, siteUrl: string): Promise<EdgeConnector> {
  const { data: row } = await db
    .from("connections")
    .select("status, meta, vault_secret_id")
    .eq("site_id", siteId)
    .eq("type", "edge")
    .maybeSingle();
  if (!row || row.status !== "connected")
    throw new NotConnectedError(
      "edge",
      "Connect Cloudflare so the edge layer can serve fixes for this locked builder",
    );
  let token = process.env.CLOUDFLARE_API_TOKEN ?? "";
  if (row.vault_secret_id) {
    const { data } = await db.rpc("read_secret", { _id: row.vault_secret_id });
    if (typeof data === "string" && data) token = data;
  }
  const m = (row.meta ?? {}) as EdgeMeta;
  const accountId = m.account_id ?? process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
  if (!token || !accountId || !m.zone_id || !m.kv_namespace_id || !m.origin) {
    throw new NotConnectedError(
      "edge",
      "The edge layer needs the Cloudflare token, account, zone, KV namespace and the builder's origin address",
    );
  }
  const host = new URL(siteUrl).host;
  return new EdgeConnector({
    cloudflare: new CloudflareClient({ accountId, zoneId: m.zone_id, apiToken: token }),
    scriptName:
      m.script_name ?? `autopilot-edge-${host.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`.slice(0, 60),
    routePattern: m.route_pattern ?? `${host}/*`,
    origin: m.origin,
    liveOrigin: siteUrl.replace(/\/$/, ""),
    kvNamespaceId: m.kv_namespace_id,
  });
}
