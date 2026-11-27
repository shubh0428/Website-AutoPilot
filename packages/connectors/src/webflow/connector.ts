// Webflow connector (spec section 8: Webflow Data API app; staged, then site publish; republish previous
// content on rollback) over Data API v2 (https://developers.webflow.com/data/reference):
// - GET    /sites/{site_id}                                   health probe
// - GET    /sites/{site_id}/custom_domains                    domains a site publish goes to
// - POST   /sites/{site_id}/publish                           site publish (pages, and every staged change)
// - GET    /collections/{collection_id}                       collection slug, for item URLs
// - GET    /collections/{collection_id}/items/{item_id}       staged item
// - GET    /collections/{collection_id}/items/{item_id}/live  live item (what visitors see)
// - PATCH  /collections/{collection_id}/items/{item_id}       staged update (not live)
// - POST   /collections/{collection_id}/items                 new staged item (created with isDraft true)
// - POST   /collections/{collection_id}/items/publish         item level publish { itemIds }
// - DELETE /collections/{collection_id}/items/{item_id}/live  unpublish (the staged item stays)
// - GET    /pages/{page_id}, PUT /pages/{page_id}             page SEO title and description (staged until
//                                                             the site is published)
// applyChange reads and snapshots everything first (live field values of each item, the SEO of each page),
// then writes staged changes only. Items whose staged version differs from live are refused, because
// publishing would push someone else's unpublished edits live too. publish() publishes only the touched
// items; a site publish runs only when page SEO changed (Webflow has no page level publish, so a site
// publish also releases any other staged edits in the site, and is limited to one per minute).
// rollback() writes the snapshot back and republishes; new items are unpublished and kept as drafts.
//
// Payload (ChangeRequest kind "content"): `WebflowChangePayload` below. Token: a Data API token or app
// with sites:read, sites:write, cms:read, cms:write, pages:read and pages:write only (no users, ecommerce
// or forms scopes).
import type { ChangeRequest, PreviewResult, PublishResult, SiteConnector } from "@autopilot/core";
import { CmsApiError, assertContentType, requestJson, sameJson } from "../headless/base";

export interface WebflowChangePayload {
  /** Field updates on existing, live CMS items. Field keys are the collection's field slugs. */
  items?: { collectionId: string; itemId: string; fieldData: Record<string, unknown> }[];
  /** New CMS items, staged as drafts. fieldData needs at least name and slug. */
  newItems?: { collectionId: string; fieldData: Record<string, unknown> & { name: string; slug: string } }[];
  /** Page SEO title and meta description. */
  pages?: { pageId: string; seo: { title?: string; description?: string } }[];
}

export interface WebflowItem {
  id: string;
  cmsLocaleId?: string;
  lastPublished: string | null;
  lastUpdated: string;
  createdOn: string;
  isArchived: boolean;
  isDraft: boolean;
  fieldData: Record<string, unknown>;
}

export interface WebflowPage {
  id: string;
  siteId: string;
  title: string;
  slug: string;
  publishedPath?: string;
  seo?: { title?: string | null; description?: string | null };
}

export interface WebflowConfig {
  /** Data API token, read from Vault by the worker. Never logged. */
  token: string;
  siteId: string;
  /** Origin visitors use, for example https://studionord.com. */
  liveOrigin: string;
  /** Default https://api.webflow.com/v2 */
  apiBase?: string;
  fetchImpl?: typeof fetch;
  /** Also publish to the webflow.io subdomain on a site publish. Default true. */
  publishToWebflowSubdomain?: boolean;
}

export interface WebflowRef {
  platform: "webflow";
  siteId: string;
  /** Item field values visitors saw before the change (only the fields this change touches). */
  items: { collectionId: string; itemId: string; before: Record<string, unknown> }[];
  created: { collectionId: string; itemId: string }[];
  pages: { pageId: string; before: { title: string | null; description: string | null } }[];
}

const enc = encodeURIComponent;

export class WebflowConnector implements SiteConnector {
  readonly kind = "webflow";
  readonly capabilities = {
    readPage: true,
    changeCode: false,
    changeContent: true,
    changeDb: false,
    preview: false,
    rollback: true,
  };
  private readonly collectionSlugs = new Map<string, string>();

  constructor(private readonly cfg: WebflowConfig) {}

  private get fetchImpl(): typeof fetch {
    return this.cfg.fetchImpl ?? fetch;
  }

  private api<T>(path: string, init: { method?: string; body?: unknown }, what: string): Promise<T> {
    const base = (this.cfg.apiBase ?? "https://api.webflow.com/v2").replace(/\/$/, "");
    return requestJson<T>(this.fetchImpl, "Webflow", this.cfg.token, `${base}${path}`, init, what);
  }

  private async collectionSlug(collectionId: string): Promise<string> {
    let slug = this.collectionSlugs.get(collectionId);
    if (!slug) {
      const c = await this.api<{ slug: string; displayName: string }>(
        `/collections/${enc(collectionId)}`,
        {},
        `reading collection ${collectionId}`,
      );
      assertContentType("Webflow", c.slug);
      slug = c.slug;
      this.collectionSlugs.set(collectionId, slug);
    }
    return slug;
  }

  private itemPath(collectionId: string, itemId: string): string {
    return `/collections/${enc(collectionId)}/items/${enc(itemId)}`;
  }

  private async publishItems(items: { collectionId: string; itemId: string }[], what: string): Promise<void> {
    const byCollection = new Map<string, string[]>();
    for (const i of items)
      byCollection.set(i.collectionId, [...(byCollection.get(i.collectionId) ?? []), i.itemId]);
    for (const [collectionId, itemIds] of byCollection) {
      const r = await this.api<{ publishedItemIds?: string[]; errors?: string[] }>(
        `/collections/${enc(collectionId)}/items/publish`,
        { method: "POST", body: { itemIds } },
        what,
      );
      if (r.errors?.length)
        throw new Error(`Webflow could not publish every item while ${what}: ${r.errors.join("; ")}`);
    }
  }

  private async publishSite(what: string): Promise<void> {
    const d = await this.api<{ customDomains: { id: string }[] }>(
      `/sites/${enc(this.cfg.siteId)}/custom_domains`,
      {},
      "reading the site's domains",
    );
    await this.api(
      `/sites/${enc(this.cfg.siteId)}/publish`,
      {
        method: "POST",
        body: {
          customDomains: d.customDomains.map((c) => c.id),
          publishToWebflowSubdomain: this.cfg.publishToWebflowSubdomain ?? true,
        },
      },
      what,
    );
  }

  async healthCheck() {
    const problems: string[] = [];
    try {
      await this.api(`/sites/${enc(this.cfg.siteId)}`, {}, `reading site ${this.cfg.siteId}`);
    } catch (e) {
      problems.push((e as Error).message);
    }
    return { ok: problems.length === 0, problems };
  }

  async readPage(url: string) {
    const res = await this.fetchImpl(url);
    if (!res.ok) throw new Error(`The page ${url} answered ${res.status}`);
    return { html: await res.text(), source: "http" as const };
  }

  async applyChange(req: ChangeRequest): Promise<PreviewResult> {
    if (req.kind !== "content")
      throw new Error(`The Webflow connector only applies content changes, not ${req.kind} changes`);
    const p = (req.payload ?? {}) as WebflowChangePayload;
    if (!p.items?.length && !p.newItems?.length && !p.pages?.length)
      throw new Error("The change has no Webflow items or pages to change");
    const ref: WebflowRef = {
      platform: "webflow",
      siteId: this.cfg.siteId,
      items: [],
      created: [],
      pages: [],
    };

    // Snapshot everything before any write.
    for (const u of p.items ?? []) {
      await this.collectionSlug(u.collectionId);
      const path = this.itemPath(u.collectionId, u.itemId);
      const staged = await this.api<WebflowItem>(path, {}, `reading item ${u.itemId}`);
      const live = await this.api<WebflowItem>(
        `${path}/live`,
        {},
        `reading the live version of item ${u.itemId}`,
      ).catch((e: unknown) => {
        if (e instanceof CmsApiError && e.status === 404) return null;
        throw e;
      });
      if (!live)
        throw new Error(`Webflow item ${u.itemId} is not published, so there is no live item to change`);
      if (!sameJson(staged.fieldData, live.fieldData)) {
        throw new Error(
          `Webflow item ${u.itemId} has unpublished edits. Publish or discard them first, so Autopilot Core does not push someone else's edits live.`,
        );
      }
      ref.items.push({
        collectionId: u.collectionId,
        itemId: u.itemId,
        before: Object.fromEntries(Object.keys(u.fieldData).map((k) => [k, live.fieldData[k] ?? null])),
      });
    }
    for (const n of p.newItems ?? []) {
      await this.collectionSlug(n.collectionId);
      if (!n.fieldData.name || !n.fieldData.slug) throw new Error("New Webflow items need a name and a slug");
    }
    for (const pg of p.pages ?? []) {
      const page = await this.api<WebflowPage>(`/pages/${enc(pg.pageId)}`, {}, `reading page ${pg.pageId}`);
      ref.pages.push({
        pageId: pg.pageId,
        before: { title: page.seo?.title ?? null, description: page.seo?.description ?? null },
      });
    }

    // Staged writes only.
    for (const u of p.items ?? [])
      await this.api(
        this.itemPath(u.collectionId, u.itemId),
        { method: "PATCH", body: { fieldData: u.fieldData } },
        `staging changes to item ${u.itemId}`,
      );
    for (const n of p.newItems ?? []) {
      const item = await this.api<WebflowItem>(
        `/collections/${enc(n.collectionId)}/items`,
        { method: "POST", body: { isArchived: false, isDraft: true, fieldData: n.fieldData } },
        `staging a new item in collection ${n.collectionId}`,
      );
      ref.created.push({ collectionId: n.collectionId, itemId: item.id });
    }
    for (const pg of p.pages ?? []) {
      const before = ref.pages.find((x) => x.pageId === pg.pageId)!.before;
      await this.api(
        `/pages/${enc(pg.pageId)}`,
        { method: "PUT", body: { seo: { ...before, ...pg.seo } } },
        `staging the SEO of page ${pg.pageId}`,
      );
    }
    return { draftRef: JSON.stringify(ref) };
  }

  async publish(draftRef: string): Promise<PublishResult> {
    const ref = this.parse(draftRef);
    for (const c of ref.created)
      await this.api(
        this.itemPath(c.collectionId, c.itemId),
        { method: "PATCH", body: { isDraft: false } },
        `marking item ${c.itemId} ready to publish`,
      );
    const items = [...ref.items, ...ref.created];
    if (items.length) await this.publishItems(items, "publishing the changed items");
    if (ref.pages.length) await this.publishSite("publishing the site");
    return { liveRef: draftRef, url: await this.liveUrl(ref) };
  }

  async rollback(liveRef: string): Promise<void> {
    const ref = this.parse(liveRef);
    for (const u of ref.items)
      await this.api(
        this.itemPath(u.collectionId, u.itemId),
        { method: "PATCH", body: { fieldData: u.before } },
        `restoring item ${u.itemId}`,
      );
    if (ref.items.length) await this.publishItems(ref.items, "republishing the previous content");
    for (const c of ref.created) {
      await this.api(
        `${this.itemPath(c.collectionId, c.itemId)}/live`,
        { method: "DELETE" },
        `unpublishing item ${c.itemId}`,
      );
      await this.api(
        this.itemPath(c.collectionId, c.itemId),
        { method: "PATCH", body: { isDraft: true } },
        `keeping item ${c.itemId} as a draft`,
      );
    }
    for (const pg of ref.pages)
      await this.api(
        `/pages/${enc(pg.pageId)}`,
        { method: "PUT", body: { seo: pg.before } },
        `restoring the SEO of page ${pg.pageId}`,
      );
    if (ref.pages.length) await this.publishSite("republishing the previous page SEO");
  }

  private parse(ref: string): WebflowRef {
    const r = JSON.parse(ref) as WebflowRef;
    if (r.platform !== "webflow") throw new Error(`This reference belongs to ${r.platform}, not Webflow`);
    if (r.siteId !== this.cfg.siteId)
      throw new Error(`This reference belongs to Webflow site ${r.siteId}, not ${this.cfg.siteId}`);
    return r;
  }

  private async liveUrl(ref: WebflowRef): Promise<string> {
    const origin = this.cfg.liveOrigin.replace(/\/$/, "");
    const item = ref.items[0] ?? ref.created[0];
    if (item) {
      const staged = await this.api<WebflowItem>(
        this.itemPath(item.collectionId, item.itemId),
        {},
        `reading item ${item.itemId}`,
      );
      return `${origin}/${await this.collectionSlug(item.collectionId)}/${String(staged.fieldData.slug)}`;
    }
    const page = await this.api<WebflowPage>(
      `/pages/${enc(ref.pages[0]!.pageId)}`,
      {},
      "reading the published page",
    );
    return `${origin}${page.publishedPath ?? `/${page.slug}`}`;
  }
}
