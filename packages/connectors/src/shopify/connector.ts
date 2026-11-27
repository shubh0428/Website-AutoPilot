// Shopify connector (spec section 8): a Shopify app on the Admin GraphQL API. Live items are never edited
// in place before publish(): theme edits go to a duplicated, unpublished theme (previewed with
// ?preview_theme_id=), new pages are created unpublished, and product field changes are held in the
// draftRef until publish() writes them. Every write is preceded by a snapshot, so rollback restores the
// previous main theme or the previous field values exactly.
//
// ChangeRequest.kind must be "content" or "code" (theme files). Payload shapes (ShopifyPayload):
//   { action: "product", productId: "gid://shopify/Product/1", seo?: { title?, description? },
//     descriptionHtml?, jsonLd? }      jsonLd goes to the product metafield autopilot.json_ld (type json),
//                                     which the theme prints as JSON-LD; null removes it.
//   { action: "page_create", title, body, handle? }
//   { action: "theme_files", files: [{ filename: "layout/theme.liquid", content }], themeName? }
//
// Scopes: only SHOPIFY_SCOPES. Customers, orders and other personal data are never requested or read.
import { setTimeout as sleep } from "node:timers/promises";
import type { ChangeRequest, PreviewResult, PublishResult, SiteConnector } from "@autopilot/core";

/** Admin API version this connector is written against (supported for 12 months after release). */
export const SHOPIFY_API_VERSION = "2026-10";

/** The only access scopes the Shopify app asks for. No customer, order or other personal data scopes. */
export const SHOPIFY_SCOPES = [
  "read_products",
  "write_products",
  "read_content",
  "write_content",
  "read_themes",
  "write_themes",
] as const;

/** Product metafield that holds JSON-LD for the theme to print. */
export const SHOPIFY_JSONLD_METAFIELD = { namespace: "autopilot", key: "json_ld" } as const;

type JsonLd = Record<string, unknown> | Record<string, unknown>[];

export type ShopifyPayload =
  | {
      action: "product";
      productId: string;
      seo?: { title?: string; description?: string };
      descriptionHtml?: string;
      jsonLd?: JsonLd | null;
    }
  | { action: "page_create"; title: string; body: string; handle?: string }
  | { action: "theme_files"; files: { filename: string; content: string }[]; themeName?: string };

/** Values of the product fields a change touches; jsonLd is the raw metafield value or null when unset. */
interface ProductFields {
  seo?: { title?: string; description?: string };
  descriptionHtml?: string;
  jsonLd?: string | null;
}

export type ShopifyDraftRef =
  | { action: "product"; productId: string; handle: string; pending: ProductFields; before?: ProductFields }
  | { action: "page_create"; pageId: string; handle: string }
  | { action: "theme_files"; draftThemeId: string; previousMainThemeId: string; filenames: string[] };

export interface ShopifyConnectorConfig {
  /** The myshopify domain, for example studio-nord.myshopify.com. */
  shop: string;
  /** Admin API access token from the app installation (read from Vault by the worker). */
  accessToken: string;
  /** Where the Admin API lives; defaults to https://{shop}. */
  adminOrigin?: string;
  /** Public storefront origin (custom domain); defaults to https://{shop}. */
  storefrontOrigin?: string;
  apiVersion?: string;
  fetchImpl?: typeof fetch;
  /** Wait between checks while a duplicated theme is still processing. */
  pollMs?: number;
  themeTimeoutMs?: number;
}

interface UserError {
  field?: string[] | null;
  message: string;
}

interface ProductSnapshot {
  id: string;
  handle: string;
  descriptionHtml: string;
  seo: { title: string | null; description: string | null };
  metafield: { id: string; value: string } | null;
}

interface Theme {
  id: string;
  name: string;
  role: string;
  processing?: boolean;
}

const PRODUCT_SNAPSHOT = `query ProductSnapshot($id: ID!) {
  product(id: $id) { id handle descriptionHtml seo { title description }
    metafield(namespace: "${SHOPIFY_JSONLD_METAFIELD.namespace}", key: "${SHOPIFY_JSONLD_METAFIELD.key}") { id value } }
}`;

const PRODUCT_UPDATE = `mutation ProductUpdate($product: ProductUpdateInput!) {
  productUpdate(product: $product) { product { id handle } userErrors { field message } }
}`;

const METAFIELDS_SET = `mutation MetafieldsSet($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) { metafields { id namespace key } userErrors { field message code } }
}`;

const METAFIELDS_DELETE = `mutation MetafieldsDelete($metafields: [MetafieldIdentifierInput!]!) {
  metafieldsDelete(metafields: $metafields) { deletedMetafields { ownerId namespace key } userErrors { field message } }
}`;

const PAGE_CREATE = `mutation PageCreate($page: PageCreateInput!) {
  pageCreate(page: $page) { page { id handle title isPublished } userErrors { code field message } }
}`;

const PAGE_UPDATE = `mutation PageUpdate($id: ID!, $page: PageUpdateInput!) {
  pageUpdate(id: $id, page: $page) { page { id handle isPublished } userErrors { code field message } }
}`;

const MAIN_THEME = `query MainTheme { themes(first: 1, roles: [MAIN]) { nodes { id name role } } }`;

const THEME_DUPLICATE = `mutation ThemeDuplicate($id: ID!, $name: String) {
  themeDuplicate(id: $id, name: $name) { newTheme { id name role processing } userErrors { field message } }
}`;

const THEME_STATUS = `query ThemeStatus($id: ID!) { theme(id: $id) { id role processing } }`;

const THEME_FILES_UPSERT = `mutation ThemeFilesUpsert($themeId: ID!, $files: [OnlineStoreThemeFilesUpsertFileInput!]!) {
  themeFilesUpsert(themeId: $themeId, files: $files) { upsertedThemeFiles { filename } userErrors { field message filename code } }
}`;

const THEME_PUBLISH = `mutation ThemePublish($id: ID!) {
  themePublish(id: $id) { theme { id role } userErrors { field message } }
}`;

const SHOP_HEALTH = `query ShopHealth { shop { name myshopifyDomain } currentAppInstallation { accessScopes { handle } } }`;

function checkUserErrors(operation: string, errors: UserError[] | undefined) {
  if (errors?.length) {
    const detail = errors
      .map((e) => (e.field?.length ? `${e.field.join(".")}: ${e.message}` : e.message))
      .join("; ");
    throw new Error(`Shopify refused ${operation}: ${detail}`);
  }
}

export class ShopifyConnector implements SiteConnector {
  readonly kind = "shopify";
  readonly capabilities = {
    readPage: true,
    changeCode: true,
    changeContent: true,
    changeDb: false,
    preview: true,
    rollback: true,
  };
  private readonly endpoint: string;
  private readonly storefront: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: ShopifyConnectorConfig) {
    const admin = (cfg.adminOrigin ?? `https://${cfg.shop}`).replace(/\/+$/, "");
    this.endpoint = `${admin}/admin/api/${cfg.apiVersion ?? SHOPIFY_API_VERSION}/graphql.json`;
    this.storefront = (cfg.storefrontOrigin ?? `https://${cfg.shop}`).replace(/\/+$/, "");
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  private async gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await this.fetchImpl(this.endpoint, {
      method: "POST",
      headers: {
        "X-Shopify-Access-Token": this.cfg.accessToken,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401)
      throw new Error("Shopify did not accept the access token (401). Reconnect the Shopify app.");
    if (res.status === 402)
      throw new Error("This Shopify store is frozen or unpaid (402), so changes cannot be made.");
    if (res.status === 403)
      throw new Error("Shopify denied access (403). The app may have been uninstalled.");
    if (!res.ok) throw new Error(`Shopify answered ${res.status} ${res.statusText}`);
    const body = (await res.json()) as { data?: T; errors?: { message: string }[] | string };
    if (body.errors) {
      const detail =
        typeof body.errors === "string" ? body.errors : body.errors.map((e) => e.message).join("; ");
      throw new Error(`Shopify rejected the request: ${detail}`);
    }
    if (!body.data) throw new Error("Shopify sent an empty response");
    return body.data;
  }

  async healthCheck() {
    const problems: string[] = [];
    try {
      const d = await this.gql<{ currentAppInstallation: { accessScopes: { handle: string }[] } }>(
        SHOP_HEALTH,
      );
      const granted = new Set(d.currentAppInstallation.accessScopes.map((s) => s.handle));
      const missing = SHOPIFY_SCOPES.filter((s) => !granted.has(s));
      if (missing.length) problems.push(`The Shopify app is missing these scopes: ${missing.join(", ")}`);
      const extra = [...granted].filter((s) => /customer|order/.test(s));
      if (extra.length)
        problems.push(`The Shopify app holds scopes Autopilot must not have: ${extra.join(", ")}`);
    } catch (e) {
      problems.push(`Shopify Admin API: ${(e as Error).message}`);
    }
    return { ok: problems.length === 0, problems };
  }

  async readPage(url: string) {
    const res = await this.fetchImpl(url);
    return { html: await res.text(), source: "http" as const };
  }

  async applyChange(req: ChangeRequest): Promise<PreviewResult> {
    if (req.kind !== "content" && req.kind !== "code")
      throw new Error(`The Shopify connector cannot apply ${req.kind} changes`);
    const p = req.payload as ShopifyPayload;
    switch (p.action) {
      case "product":
        return this.draftProduct(p);
      case "page_create":
        return this.draftPage(p);
      case "theme_files":
        return this.draftTheme(p);
      default: {
        const unknownAction: never = p;
        throw new Error(`Unknown Shopify change action in ${JSON.stringify(unknownAction)}`);
      }
    }
  }

  private async product(id: string): Promise<ProductSnapshot> {
    const d = await this.gql<{ product: ProductSnapshot | null }>(PRODUCT_SNAPSHOT, { id });
    if (!d.product) throw new Error(`No Shopify product has the id ${id}`);
    return d.product;
  }

  /** Current values of exactly the fields `touched` names. */
  private snapshot(p: ProductSnapshot, touched: ProductFields): ProductFields {
    const before: ProductFields = {};
    if (touched.seo) {
      before.seo = {};
      if ("title" in touched.seo) before.seo.title = p.seo.title ?? "";
      if ("description" in touched.seo) before.seo.description = p.seo.description ?? "";
    }
    if ("descriptionHtml" in touched) before.descriptionHtml = p.descriptionHtml;
    if ("jsonLd" in touched) before.jsonLd = p.metafield?.value ?? null;
    return before;
  }

  /** Product fields have no draft state in Shopify: the change waits in the draftRef until publish(). */
  private async draftProduct(p: Extract<ShopifyPayload, { action: "product" }>): Promise<PreviewResult> {
    const product = await this.product(p.productId);
    const pending: ProductFields = {};
    if (p.seo) pending.seo = p.seo;
    if (p.descriptionHtml !== undefined) pending.descriptionHtml = p.descriptionHtml;
    if (p.jsonLd !== undefined) pending.jsonLd = p.jsonLd === null ? null : JSON.stringify(p.jsonLd);
    if (!Object.keys(pending).length)
      throw new Error("A Shopify product change needs seo, descriptionHtml or jsonLd");
    const ref: ShopifyDraftRef = {
      action: "product",
      productId: product.id,
      handle: product.handle,
      pending,
    };
    return { draftRef: JSON.stringify(ref) };
  }

  private async writeProduct(productId: string, fields: ProductFields) {
    if (fields.seo || fields.descriptionHtml !== undefined) {
      const product: Record<string, unknown> = { id: productId };
      if (fields.seo) product.seo = fields.seo;
      if (fields.descriptionHtml !== undefined) product.descriptionHtml = fields.descriptionHtml;
      const d = await this.gql<{ productUpdate: { userErrors: UserError[] } }>(PRODUCT_UPDATE, { product });
      checkUserErrors("the product update", d.productUpdate.userErrors);
    }
    if (fields.jsonLd === null) {
      const d = await this.gql<{ metafieldsDelete: { userErrors: UserError[] } }>(METAFIELDS_DELETE, {
        metafields: [{ ownerId: productId, ...SHOPIFY_JSONLD_METAFIELD }],
      });
      checkUserErrors("removing the JSON-LD metafield", d.metafieldsDelete.userErrors);
    } else if (fields.jsonLd !== undefined) {
      const d = await this.gql<{ metafieldsSet: { userErrors: UserError[] } }>(METAFIELDS_SET, {
        metafields: [{ ownerId: productId, ...SHOPIFY_JSONLD_METAFIELD, type: "json", value: fields.jsonLd }],
      });
      checkUserErrors("saving the JSON-LD metafield", d.metafieldsSet.userErrors);
    }
  }

  private async draftPage(p: Extract<ShopifyPayload, { action: "page_create" }>): Promise<PreviewResult> {
    const page: Record<string, unknown> = { title: p.title, body: p.body, isPublished: false };
    if (p.handle) page.handle = p.handle;
    const d = await this.gql<{
      pageCreate: { page: { id: string; handle: string } | null; userErrors: UserError[] };
    }>(PAGE_CREATE, { page });
    checkUserErrors("creating the page", d.pageCreate.userErrors);
    const created = d.pageCreate.page!;
    // Unpublished pages are only visible inside the Shopify admin, so there is no public preview link.
    const ref: ShopifyDraftRef = { action: "page_create", pageId: created.id, handle: created.handle };
    return { draftRef: JSON.stringify(ref) };
  }

  private async mainTheme(): Promise<Theme> {
    const d = await this.gql<{ themes: { nodes: Theme[] } }>(MAIN_THEME);
    const main = d.themes.nodes[0];
    if (!main) throw new Error("This Shopify store has no published theme");
    return main;
  }

  private async draftTheme(p: Extract<ShopifyPayload, { action: "theme_files" }>): Promise<PreviewResult> {
    if (!p.files.length) throw new Error("A theme change needs at least one file");
    // Snapshot: the live theme stays untouched and is what rollback republishes.
    const main = await this.mainTheme();
    const dup = await this.gql<{ themeDuplicate: { newTheme: Theme | null; userErrors: UserError[] } }>(
      THEME_DUPLICATE,
      {
        id: main.id,
        name: (p.themeName ?? `Autopilot draft of ${main.name}`).slice(0, 50),
      },
    );
    checkUserErrors("duplicating the live theme", dup.themeDuplicate.userErrors);
    const draft = dup.themeDuplicate.newTheme!;
    if (draft.processing) await this.waitForTheme(draft.id);
    const up = await this.gql<{ themeFilesUpsert: { userErrors: UserError[] } }>(THEME_FILES_UPSERT, {
      themeId: draft.id,
      files: p.files.map((f) => ({ filename: f.filename, body: { type: "TEXT", value: f.content } })),
    });
    checkUserErrors("saving the theme files", up.themeFilesUpsert.userErrors);
    const ref: ShopifyDraftRef = {
      action: "theme_files",
      draftThemeId: draft.id,
      previousMainThemeId: main.id,
      filenames: p.files.map((f) => f.filename),
    };
    const numericId = draft.id.split("/").pop();
    return { previewUrl: `${this.storefront}/?preview_theme_id=${numericId}`, draftRef: JSON.stringify(ref) };
  }

  private async waitForTheme(id: string) {
    const deadline = Date.now() + (this.cfg.themeTimeoutMs ?? 120_000);
    for (;;) {
      const d = await this.gql<{ theme: Theme | null }>(THEME_STATUS, { id });
      if (!d.theme) throw new Error("The duplicated Shopify theme disappeared while it was being copied");
      if (!d.theme.processing) return;
      if (Date.now() > deadline)
        throw new Error("Shopify is still copying the theme; try the change again in a few minutes");
      await sleep(this.cfg.pollMs ?? 2000);
    }
  }

  private async publishTheme(id: string) {
    const d = await this.gql<{ themePublish: { userErrors: UserError[] } }>(THEME_PUBLISH, { id });
    checkUserErrors("publishing the theme", d.themePublish.userErrors);
  }

  async publish(draftRef: string): Promise<PublishResult> {
    const ref = JSON.parse(draftRef) as ShopifyDraftRef;
    switch (ref.action) {
      case "product": {
        // Snapshot right before the write, so rollback restores what was live at publish time.
        const before = this.snapshot(await this.product(ref.productId), ref.pending);
        await this.writeProduct(ref.productId, ref.pending);
        const live: ShopifyDraftRef = { ...ref, before };
        return { liveRef: JSON.stringify(live), url: `${this.storefront}/products/${ref.handle}` };
      }
      case "page_create": {
        const d = await this.gql<{ pageUpdate: { userErrors: UserError[] } }>(PAGE_UPDATE, {
          id: ref.pageId,
          page: { isPublished: true },
        });
        checkUserErrors("publishing the page", d.pageUpdate.userErrors);
        return { liveRef: draftRef, url: `${this.storefront}/pages/${ref.handle}` };
      }
      case "theme_files": {
        const main = await this.mainTheme();
        if (main.id !== ref.previousMainThemeId) {
          throw new Error(
            "The live Shopify theme changed after this draft was made, so publishing it would undo that change. Make the draft again.",
          );
        }
        await this.publishTheme(ref.draftThemeId);
        return { liveRef: draftRef, url: this.storefront };
      }
    }
  }

  async rollback(liveRef: string): Promise<void> {
    const ref = JSON.parse(liveRef) as ShopifyDraftRef;
    switch (ref.action) {
      case "product":
        if (!ref.before)
          throw new Error("This Shopify change was never published, so there is nothing to roll back");
        await this.writeProduct(ref.productId, ref.before);
        return;
      case "page_create": {
        // Never delete: the page goes back to unpublished.
        const d = await this.gql<{ pageUpdate: { userErrors: UserError[] } }>(PAGE_UPDATE, {
          id: ref.pageId,
          page: { isPublished: false },
        });
        checkUserErrors("unpublishing the page", d.pageUpdate.userErrors);
        return;
      }
      case "theme_files":
        await this.publishTheme(ref.previousMainThemeId);
        return;
    }
  }
}
