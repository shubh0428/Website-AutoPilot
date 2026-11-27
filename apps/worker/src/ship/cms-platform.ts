// CMS mode connectors (spec section 8): WordPress, Shopify, Webflow, Sanity, Contentful, Strapi.
// The secret (application password or API token) comes from Vault; everything else from connections.meta,
// saved by the onboarding wizard.
import type { Db, SiteConnector } from "@autopilot/core";
import {
  ContentfulConnector,
  SanityConnector,
  ShopifyConnector,
  StrapiConnector,
  WebflowConnector,
  WordPressConnector,
} from "@autopilot/connectors";
import { NotConnectedError } from "./platform";

export const CMS_TYPES = ["wordpress", "shopify", "webflow", "sanity", "contentful", "strapi"] as const;
export type CmsType = (typeof CMS_TYPES)[number];

type Meta = Record<string, string | undefined> & { collections?: string[] };

export function buildCmsConnector(type: CmsType, secret: string, meta: Meta, siteUrl: string): SiteConnector {
  const origin = meta.live_origin ?? siteUrl.replace(/\/$/, "");
  switch (type) {
    case "wordpress":
      return new WordPressConnector({
        siteUrl: meta.site_url ?? origin,
        username: meta.username ?? "",
        applicationPassword: secret,
      });
    case "shopify":
      return new ShopifyConnector({ shop: meta.shop ?? "", accessToken: secret, storefrontOrigin: origin });
    case "webflow":
      return new WebflowConnector({ token: secret, siteId: meta.site_id ?? "", liveOrigin: origin });
    case "sanity":
      return new SanityConnector({
        token: secret,
        projectId: meta.project_id ?? "",
        dataset: meta.dataset ?? "production",
        rebuildHookUrl: meta.rebuild_hook_url,
        urlPattern: meta.url_pattern,
      });
    case "contentful":
      return new ContentfulConnector({
        token: secret,
        spaceId: meta.space_id ?? "",
        environmentId: meta.environment_id,
        locale: meta.locale,
        rebuildHookUrl: meta.rebuild_hook_url,
        urlPattern: meta.url_pattern,
      });
    case "strapi":
      return new StrapiConnector({
        token: secret,
        apiBase: meta.api_base ?? "",
        version: meta.strapi_version === "4" ? 4 : 5,
        collections: meta.collections ?? [],
        rebuildHookUrl: meta.rebuild_hook_url,
        urlPattern: meta.url_pattern,
      });
  }
}

export async function cmsConnectorFor(
  db: Db,
  siteId: string,
  siteUrl: string,
): Promise<{ connector: SiteConnector; type: CmsType }> {
  const { data: rows } = await db
    .from("connections")
    .select("type, status, meta, vault_secret_id")
    .eq("site_id", siteId)
    .in("type", [...CMS_TYPES])
    .eq("status", "connected");
  const row = rows?.[0];
  if (!row?.vault_secret_id)
    throw new NotConnectedError("cms", "Connect your CMS or store so agents can draft content changes");
  const { data: secret } = await db.rpc("read_secret", { _id: row.vault_secret_id });
  if (typeof secret !== "string" || !secret)
    throw new NotConnectedError("cms", "The CMS key is missing from the vault: connect it again");
  return {
    connector: buildCmsConnector(row.type as CmsType, secret, (row.meta ?? {}) as Meta, siteUrl),
    type: row.type as CmsType,
  };
}
