// Strapi connector (spec section 8, headless CMS) over the REST API with Draft & Publish enabled.
// Strapi 5 (https://docs.strapi.io/cms/api/rest/status), entries are addressed by documentId:
// - GET    /api/{plural}/{documentId}?status=draft    the draft version; without status, the published one
// - PUT    /api/{plural}/{documentId}?status=draft    { data } updates the draft without publishing
// - POST   /api/{plural}?status=draft                 { data } creates a draft
// - PUT    /api/{plural}/{documentId}                 { data: {} } publishes the draft as it is
// - DELETE /api/{plural}/{documentId}                 used only to take away an entry this change created
//   (Strapi 5 REST has no unpublish), never for existing content
// Strapi 4 (https://docs-v4.strapi.io/dev-docs/api/rest), entries are addressed by numeric id and wrapped
// in { id, attributes }; a published entry has no separate draft, so editing it would change the live site.
// The connector therefore keeps a v4 update inside the draftRef (snapshot plus the new values) and writes
// it only in publish(), after checking nobody edited the entry since. New v4 entries are created with
// publishedAt null (a real draft), published by setting publishedAt, and unpublished on rollback.
// Rollback writes the snapshotted published values back (published straight away), then the rebuild hook.
//
// Payload (HeadlessChangePayload): update[].type and create[].type are plural API ids ("articles") and
// must be in `collections`; update[].id is the documentId (v5) or numeric id (v4). Token: a custom API
// token with find, findOne, create, update (and delete for v5 rollback of new entries) on those
// collections only; never on users-permissions.
import {
  CmsApiError,
  HeadlessConnector,
  assertContentType,
  sameJson,
  slugValue,
  type HeadlessBaseConfig,
  type HeadlessChangePayload,
  type PublishedDraft,
} from "../base";

export type StrapiVersion = 4 | 5;

/** Fields Strapi manages itself; never compared, snapshotted or written back. */
const STRAPI_SYSTEM_FIELDS = new Set([
  "id",
  "documentId",
  "createdAt",
  "updatedAt",
  "publishedAt",
  "locale",
  "localizations",
  "createdBy",
  "updatedBy",
]);

/** Flattens a REST entry (v4 { id, attributes } or v5 flat) to { id, fields }. */
export function strapiEntry(
  version: StrapiVersion,
  data: Record<string, unknown>,
): { id: string; fields: Record<string, unknown> } {
  if (version === 4) {
    const attributes =
      data.attributes && typeof data.attributes === "object"
        ? (data.attributes as Record<string, unknown>)
        : {};
    return { id: String(data.id), fields: attributes };
  }
  return { id: String(data.documentId), fields: data };
}

/** REST path for one entry: v5 by documentId with status, v4 by id with publicationState. */
export function strapiEntryPath(
  version: StrapiVersion,
  type: string,
  id: string,
  read: "draft" | "published",
): string {
  const base = `/api/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
  if (version === 5) return read === "draft" ? `${base}?status=draft` : base;
  return read === "draft" ? `${base}?publicationState=preview` : base;
}

function contentOnly(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([k]) => !STRAPI_SYSTEM_FIELDS.has(k)));
}

function pick(fields: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, fields[k] ?? null]));
}

export interface StrapiConfig extends HeadlessBaseConfig {
  /** Strapi server, for example https://cms.example.com (no default: Strapi is self hosted). */
  apiBase: string;
  /** Default 5. */
  version?: StrapiVersion;
  /** Plural API ids the client confirmed as content ("articles", "pages"). Nothing else is written. */
  collections: string[];
}

export interface StrapiRef {
  platform: "strapi";
  version: StrapiVersion;
  /** before: published values of the changed fields; fields and updatedAt: the held v4 change. */
  updated: {
    type: string;
    id: string;
    before: Record<string, unknown>;
    fields?: Record<string, unknown>;
    updatedAt?: string;
  }[];
  created: { type: string; id: string }[];
}

type StrapiBody = { data: Record<string, unknown> | null };

export class StrapiConnector extends HeadlessConnector<StrapiRef> {
  readonly kind = "strapi";
  protected readonly platform = "Strapi";

  constructor(private readonly cfg: StrapiConfig) {
    super(cfg);
    if (!cfg.collections.length) throw new Error("Strapi needs at least one confirmed content collection");
  }

  private get version(): StrapiVersion {
    return this.cfg.version ?? 5;
  }

  private url(path: string): string {
    return `${this.cfg.apiBase.replace(/\/$/, "")}${path}`;
  }

  private collection(type: string | undefined): string {
    if (!type) throw new Error("Strapi changes need the collection (plural API id) of each entry");
    assertContentType("Strapi", type);
    if (!this.cfg.collections.includes(type))
      throw new Error(
        `Strapi collection "${type}" is not confirmed as content, so Autopilot Core will not write to it`,
      );
    return type;
  }

  private async read(
    type: string,
    id: string,
    read: "draft" | "published",
    what: string,
  ): Promise<{ id: string; fields: Record<string, unknown> }> {
    const r = await this.api<StrapiBody>(this.url(strapiEntryPath(this.version, type, id, read)), {}, what);
    if (!r.data) throw new Error(`Strapi entry ${type}/${id} was not found`);
    return strapiEntry(this.version, r.data);
  }

  private put(path: string, data: Record<string, unknown>, what: string): Promise<StrapiBody> {
    return this.api<StrapiBody>(this.url(path), { method: "PUT", body: { data } }, what);
  }

  protected async probe(): Promise<void> {
    const type = this.cfg.collections[0]!;
    await this.api(
      this.url(`/api/${encodeURIComponent(type)}?pagination[pageSize]=1`),
      {},
      `reading the ${type} collection`,
    );
  }

  protected async draft(p: HeadlessChangePayload): Promise<StrapiRef> {
    const ref: StrapiRef = { platform: "strapi", version: this.version, updated: [], created: [] };
    // Snapshot every entry before any write.
    for (const u of p.update ?? []) {
      const type = this.collection(u.type);
      const keys = Object.keys(u.fields);
      const bad = keys.filter((k) => STRAPI_SYSTEM_FIELDS.has(k));
      if (bad.length) throw new Error(`Strapi system fields cannot be changed: ${bad.join(", ")}`);
      if (this.version === 5) {
        const live = await this.read(
          type,
          u.id,
          "published",
          `reading the published ${type} entry ${u.id}`,
        ).catch((e: unknown) => {
          if (e instanceof CmsApiError && e.status === 404)
            throw new Error(
              `Strapi entry ${type}/${u.id} is not published, so there is no live entry to change`,
            );
          throw e;
        });
        const draft = await this.read(type, u.id, "draft", `reading the draft of ${type} entry ${u.id}`);
        if (!sameJson(contentOnly(live.fields), contentOnly(draft.fields))) {
          throw new Error(
            `Strapi entry ${type}/${u.id} has unpublished edits. Publish or discard them first, so Autopilot Core does not push someone else's edits live.`,
          );
        }
        ref.updated.push({ type, id: u.id, before: pick(live.fields, keys), fields: u.fields });
      } else {
        const e = await this.read(type, u.id, "draft", `reading ${type} entry ${u.id}`);
        if (!e.fields.publishedAt)
          throw new Error(
            `Strapi entry ${type}/${u.id} is not published, so there is no live entry to change`,
          );
        ref.updated.push({
          type,
          id: u.id,
          before: pick(e.fields, keys),
          fields: u.fields,
          updatedAt: String(e.fields.updatedAt),
        });
      }
    }
    if (this.version === 5) {
      for (const u of ref.updated)
        await this.put(
          strapiEntryPath(5, u.type, u.id, "draft"),
          u.fields!,
          `saving a draft of ${u.type} entry ${u.id}`,
        );
    }
    for (const c of p.create ?? []) {
      const type = this.collection(c.type);
      const path =
        this.version === 5
          ? `/api/${encodeURIComponent(type)}?status=draft`
          : `/api/${encodeURIComponent(type)}`;
      const data = this.version === 5 ? c.fields : { ...c.fields, publishedAt: null };
      const r = await this.api<StrapiBody>(
        this.url(path),
        { method: "POST", body: { data } },
        `creating a draft ${type} entry`,
      );
      if (!r.data) throw new Error(`Strapi did not return the new ${type} entry`);
      ref.created.push({ type, id: strapiEntry(this.version, r.data).id });
    }
    return ref;
  }

  protected async publishDraft(ref: StrapiRef): Promise<PublishedDraft<StrapiRef>> {
    let slug: string | undefined;
    const note = (r: StrapiBody) => {
      if (r.data) slug ??= slugValue(strapiEntry(ref.version, r.data).fields[this.slugField]);
    };
    for (const u of ref.updated) {
      if (ref.version === 5) {
        note(
          await this.put(
            strapiEntryPath(5, u.type, u.id, "published"),
            {},
            `publishing ${u.type} entry ${u.id}`,
          ),
        );
      } else {
        const e = await this.read(u.type, u.id, "draft", `reading ${u.type} entry ${u.id}`);
        if (String(e.fields.updatedAt) !== u.updatedAt)
          throw new Error(
            `Strapi entry ${u.type}/${u.id} was edited after Autopilot Core drafted the change, so it was not published`,
          );
        note(
          await this.put(
            strapiEntryPath(4, u.type, u.id, "published"),
            u.fields!,
            `publishing ${u.type} entry ${u.id}`,
          ),
        );
      }
    }
    for (const c of ref.created) {
      const data = ref.version === 5 ? {} : { publishedAt: new Date().toISOString() };
      note(
        await this.put(
          strapiEntryPath(ref.version, c.type, c.id, "published"),
          data,
          `publishing ${c.type} entry ${c.id}`,
        ),
      );
    }
    return { ref, slug };
  }

  protected async restore(ref: StrapiRef): Promise<void> {
    for (const u of ref.updated)
      await this.put(
        strapiEntryPath(ref.version, u.type, u.id, "published"),
        u.before,
        `restoring ${u.type} entry ${u.id}`,
      );
    for (const c of ref.created) {
      if (ref.version === 5) {
        await this.api(
          this.url(strapiEntryPath(5, c.type, c.id, "published")),
          { method: "DELETE" },
          `taking down ${c.type} entry ${c.id}`,
        );
      } else {
        await this.put(
          strapiEntryPath(4, c.type, c.id, "published"),
          { publishedAt: null },
          `unpublishing ${c.type} entry ${c.id}`,
        );
      }
    }
  }
}
