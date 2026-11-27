// Contentful connector (spec section 8, headless CMS) over the Content Management API
// (https://www.contentful.com/developers/docs/references/content-management-api/):
// - GET    /spaces/{space}/environments/{env}                      health probe
// - GET    /spaces/{space}/environments/{env}/entries/{id}         entry with sys.version and fields
// - PUT    /spaces/{space}/environments/{env}/entries/{id}         update the draft (whole fields object),
//                                                                  needs X-Contentful-Version
// - POST   /spaces/{space}/environments/{env}/entries              create a draft, needs X-Contentful-Content-Type
// - PUT    /spaces/{space}/environments/{env}/entries/{id}/published   publish, needs X-Contentful-Version
// - DELETE /spaces/{space}/environments/{env}/entries/{id}/published   unpublish, needs X-Contentful-Version
// Every write sends the version it read, so a concurrent edit makes Contentful answer 409 VersionMismatch
// instead of overwriting it. Only entries that are live with no pending edits are changed, so the fields
// read before the write are exactly the published version: that snapshot is what rollback puts back and
// republishes. New entries are unpublished on rollback (kept as drafts, never deleted).
//
// Payload (HeadlessChangePayload): update[].id is the entry id; update[].type is ignored (the entry's
// content type is checked). create[].type is the content type id. fields are plain values written to
// `locale` (default "en-US"). Token: a CMA token for this space only.
import {
  HeadlessConnector,
  assertContentType,
  slugValue,
  type HeadlessBaseConfig,
  type HeadlessChangePayload,
  type PublishedDraft,
} from "../base";

export type ContentfulFields = Record<string, Record<string, unknown>>;

export interface ContentfulEntry {
  sys: {
    id: string;
    type: "Entry";
    version: number;
    publishedVersion?: number;
    publishedCounter?: number;
    contentType: { sys: { id: string; type: "Link"; linkType: "ContentType" } };
  };
  fields: ContentfulFields;
}

/** Contentful's own status rule: published when version is exactly one past publishedVersion. */
export function contentfulEntryStatus(sys: {
  version: number;
  publishedVersion?: number;
}): "draft" | "published" | "changed" {
  if (!sys.publishedVersion) return "draft";
  return sys.version === sys.publishedVersion + 1 ? "published" : "changed";
}

/** Headers for a versioned CMA write. */
export function contentfulVersionHeaders(version: number, contentType?: string): Record<string, string> {
  return {
    "content-type": "application/vnd.contentful.management.v1+json",
    "x-contentful-version": String(version),
    ...(contentType ? { "x-contentful-content-type": contentType } : {}),
  };
}

export interface ContentfulConfig extends HeadlessBaseConfig {
  spaceId: string;
  /** Default "master". */
  environmentId?: string;
  /** Locale fields are written to. Default "en-US". */
  locale?: string;
  /** Default https://api.contentful.com */
  apiBase?: string;
}

export interface ContentfulRef {
  platform: "contentful";
  /** Entries this change edits, with the published fields and version read before the write. */
  updated: {
    id: string;
    before: { version: number; publishedVersion: number; fields: ContentfulFields };
    draftVersion: number;
  }[];
  /** Entries this change created. */
  created: { id: string; draftVersion: number }[];
}

export class ContentfulConnector extends HeadlessConnector<ContentfulRef> {
  readonly kind = "contentful";
  protected readonly platform = "Contentful";

  constructor(private readonly cfg: ContentfulConfig) {
    super(cfg);
  }

  private get locale(): string {
    return this.cfg.locale ?? "en-US";
  }

  private env(path = ""): string {
    const base = (this.cfg.apiBase ?? "https://api.contentful.com").replace(/\/$/, "");
    return `${base}/spaces/${encodeURIComponent(this.cfg.spaceId)}/environments/${encodeURIComponent(this.cfg.environmentId ?? "master")}${path}`;
  }

  private entry(id: string, what: string): Promise<ContentfulEntry> {
    return this.api<ContentfulEntry>(this.env(`/entries/${encodeURIComponent(id)}`), {}, what);
  }

  private localize(fields: Record<string, unknown>, onto: ContentfulFields = {}): ContentfulFields {
    const out: ContentfulFields = { ...onto };
    for (const [k, v] of Object.entries(fields)) out[k] = { ...onto[k], [this.locale]: v };
    return out;
  }

  private async putFields(
    id: string,
    version: number,
    fields: ContentfulFields,
    what: string,
  ): Promise<ContentfulEntry> {
    return this.api<ContentfulEntry>(
      this.env(`/entries/${encodeURIComponent(id)}`),
      { method: "PUT", headers: contentfulVersionHeaders(version), body: { fields } },
      what,
    );
  }

  private async publishVersion(id: string, version: number): Promise<ContentfulEntry> {
    return this.api<ContentfulEntry>(
      this.env(`/entries/${encodeURIComponent(id)}/published`),
      { method: "PUT", headers: contentfulVersionHeaders(version) },
      `publishing entry ${id}`,
    );
  }

  protected async probe(): Promise<void> {
    await this.api(
      this.env(),
      {},
      `reading environment ${this.cfg.environmentId ?? "master"} of space ${this.cfg.spaceId}`,
    );
  }

  protected async draft(p: HeadlessChangePayload): Promise<ContentfulRef> {
    const ref: ContentfulRef = { platform: "contentful", updated: [], created: [] };
    const entries: ContentfulEntry[] = [];
    // Snapshot every entry before any write.
    for (const u of p.update ?? []) {
      const e = await this.entry(u.id, `reading entry ${u.id}`);
      const status = contentfulEntryStatus(e.sys);
      if (status === "draft")
        throw new Error(`Contentful entry ${u.id} is not published, so there is no live entry to change`);
      if (status === "changed") {
        throw new Error(
          `Contentful entry ${u.id} has unpublished edits. Publish or discard them first, so Autopilot Core does not push someone else's edits live.`,
        );
      }
      assertContentType("Contentful", e.sys.contentType.sys.id);
      entries.push(e);
    }
    for (const [i, u] of (p.update ?? []).entries()) {
      const e = entries[i]!;
      const saved = await this.putFields(
        e.sys.id,
        e.sys.version,
        this.localize(u.fields, e.fields),
        `saving a draft of entry ${e.sys.id}`,
      );
      ref.updated.push({
        id: e.sys.id,
        before: { version: e.sys.version, publishedVersion: e.sys.publishedVersion!, fields: e.fields },
        draftVersion: saved.sys.version,
      });
    }
    for (const c of p.create ?? []) {
      const created = await this.api<ContentfulEntry>(
        this.env("/entries"),
        {
          method: "POST",
          headers: {
            "content-type": "application/vnd.contentful.management.v1+json",
            "x-contentful-content-type": c.type,
          },
          body: { fields: this.localize(c.fields) },
        },
        `creating a draft ${c.type} entry`,
      );
      ref.created.push({ id: created.sys.id, draftVersion: created.sys.version });
    }
    return ref;
  }

  protected async publishDraft(ref: ContentfulRef): Promise<PublishedDraft<ContentfulRef>> {
    let slug: string | undefined;
    for (const d of [...ref.updated, ...ref.created]) {
      const e = await this.entry(d.id, `reading the draft of entry ${d.id}`);
      if (e.sys.version !== d.draftVersion)
        throw new Error(
          `Contentful entry ${d.id} was edited after Autopilot Core drafted it, so it was not published`,
        );
      const published = await this.publishVersion(d.id, e.sys.version);
      slug ??= slugValue(published.fields[this.slugField]?.[this.locale]);
    }
    return { ref, slug };
  }

  protected async restore(ref: ContentfulRef): Promise<void> {
    for (const u of ref.updated) {
      const e = await this.entry(u.id, `reading entry ${u.id} to roll it back`);
      const saved = await this.putFields(
        u.id,
        e.sys.version,
        u.before.fields,
        `restoring entry ${u.id} to version ${u.before.publishedVersion}`,
      );
      await this.publishVersion(u.id, saved.sys.version);
    }
    for (const c of ref.created) {
      const e = await this.entry(c.id, `reading entry ${c.id} to unpublish it`);
      if (!e.sys.publishedVersion) continue;
      await this.api(
        this.env(`/entries/${encodeURIComponent(c.id)}/published`),
        { method: "DELETE", headers: contentfulVersionHeaders(e.sys.version) },
        `unpublishing entry ${c.id}`,
      );
    }
  }
}
