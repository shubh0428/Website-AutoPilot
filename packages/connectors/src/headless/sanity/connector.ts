// Sanity connector (spec section 8, headless CMS) over the HTTP API (https://www.sanity.io/docs/http-api):
// - GET  /{apiVersion}/data/doc/{dataset}/{id1,id2}   reads documents ({ documents, omitted })
// - POST /{apiVersion}/data/mutate/{dataset}           one transaction of create, createOrReplace,
//                                                     createIfNotExists, patch and delete mutations
// - GET  /{apiVersion}/data/query/{dataset}?query=     health probe (count(*))
// Drafts in Sanity are documents whose id starts with "drafts."; the published document has the bare id.
// applyChange snapshots the published document, then writes only "drafts.<id>". publish() replaces the
// published document with the draft and deletes the draft in one transaction (what Studio's Publish does).
// rollback() writes the snapshotted revision back as the published document; new documents go back to
// being drafts (unpublished, never deleted).
//
// Payload (HeadlessChangePayload): update[].id is the published id (a "drafts." id is accepted and
// normalised); update[].type is ignored (the document's own _type is checked). create[].type is the
// document _type. fields are top level document attributes; names starting with "_" are refused.
// Token: an API token with Editor rights on the dataset. Never request access to user or member data.
import { randomUUID } from "node:crypto";
import {
  HeadlessConnector,
  assertContentType,
  slugValue,
  type HeadlessBaseConfig,
  type HeadlessChangePayload,
  type PublishedDraft,
} from "../base";

export const SANITY_DRAFT_PREFIX = "drafts.";

/** The published id for any Sanity document id ("drafts.abc" and "abc" both give "abc"). */
export function sanityPublishedId(id: string): string {
  if (id.startsWith("versions."))
    throw new Error(`Sanity document ${id} belongs to a content release, which Autopilot Core does not edit`);
  return id.startsWith(SANITY_DRAFT_PREFIX) ? id.slice(SANITY_DRAFT_PREFIX.length) : id;
}

/** The draft id for any Sanity document id. */
export function sanityDraftId(id: string): string {
  return SANITY_DRAFT_PREFIX + sanityPublishedId(id);
}

export interface SanityDocument {
  _id: string;
  _type: string;
  _rev?: string;
  _createdAt?: string;
  _updatedAt?: string;
  [field: string]: unknown;
}

export type SanityMutation =
  | { create: SanityDocument }
  | { createOrReplace: SanityDocument }
  | { createIfNotExists: SanityDocument }
  | { patch: { id: string; set?: Record<string, unknown>; ifRevisionID?: string } }
  | { delete: { id: string } };

export interface SanityConfig extends HeadlessBaseConfig {
  projectId: string;
  dataset: string;
  /** Dated API version. Default "v2025-02-19". */
  apiVersion?: string;
  /** Default https://{projectId}.api.sanity.io */
  apiBase?: string;
}

export interface SanityRef {
  platform: "sanity";
  /** Published documents this change replaces, snapshotted whole before any write. */
  updated: { id: string; before: SanityDocument }[];
  /** Documents this change created (published ids). */
  created: { id: string }[];
}

/** Strips the fields Sanity manages itself, so a document can be written back. */
function writable(doc: SanityDocument, id: string): SanityDocument {
  const { _rev: _r, _createdAt: _c, _updatedAt: _u, ...rest } = doc;
  return { ...rest, _id: id };
}

function assertFields(fields: Record<string, unknown>): void {
  const bad = Object.keys(fields).filter((k) => k.startsWith("_"));
  if (bad.length) throw new Error(`Sanity system fields cannot be changed: ${bad.join(", ")}`);
}

export class SanityConnector extends HeadlessConnector<SanityRef> {
  readonly kind = "sanity";
  protected readonly platform = "Sanity";

  constructor(private readonly cfg: SanityConfig) {
    super(cfg);
  }

  private url(path: string): string {
    const base = (this.cfg.apiBase ?? `https://${this.cfg.projectId}.api.sanity.io`).replace(/\/$/, "");
    return `${base}/${this.cfg.apiVersion ?? "v2025-02-19"}${path}`;
  }

  private async docs(ids: string[], what: string): Promise<Map<string, SanityDocument>> {
    const ds = encodeURIComponent(this.cfg.dataset);
    const r = await this.api<{ documents: SanityDocument[] }>(
      this.url(`/data/doc/${ds}/${ids.map(encodeURIComponent).join(",")}`),
      {},
      what,
    );
    return new Map(r.documents.map((d) => [d._id, d]));
  }

  private async mutate(mutations: SanityMutation[], what: string): Promise<void> {
    if (!mutations.length) return;
    await this.api(
      this.url(`/data/mutate/${encodeURIComponent(this.cfg.dataset)}?returnIds=true&visibility=sync`),
      { method: "POST", body: { mutations } },
      what,
    );
  }

  protected async probe(): Promise<void> {
    await this.api(
      this.url(`/data/query/${encodeURIComponent(this.cfg.dataset)}?query=${encodeURIComponent("count(*)")}`),
      {},
      `reading dataset ${this.cfg.dataset}`,
    );
  }

  protected async draft(p: HeadlessChangePayload): Promise<SanityRef> {
    const ref: SanityRef = { platform: "sanity", updated: [], created: [] };
    const mutations: SanityMutation[] = [];
    const ids = (p.update ?? []).map((u) => sanityPublishedId(u.id));
    const found = ids.length
      ? await this.docs(
          ids.flatMap((id) => [id, sanityDraftId(id)]),
          "reading the documents to change",
        )
      : new Map<string, SanityDocument>();
    for (const [i, u] of (p.update ?? []).entries()) {
      assertFields(u.fields);
      const id = ids[i]!;
      if (found.has(sanityDraftId(id))) {
        throw new Error(
          `Sanity document ${id} has unpublished edits in Studio. Publish or discard them first, so Autopilot Core does not push someone else's edits live.`,
        );
      }
      const published = found.get(id);
      if (!published)
        throw new Error(`Sanity document ${id} is not published, so there is no live entry to change`);
      assertContentType("Sanity", published._type);
      ref.updated.push({ id, before: published });
      mutations.push({ create: { ...writable(published, sanityDraftId(id)), ...u.fields } });
    }
    for (const c of p.create ?? []) {
      assertFields(c.fields);
      const id = randomUUID();
      ref.created.push({ id });
      mutations.push({ create: { ...c.fields, _id: sanityDraftId(id), _type: c.type } });
    }
    await this.mutate(mutations, "saving the drafts");
    return ref;
  }

  protected async publishDraft(ref: SanityRef): Promise<PublishedDraft<SanityRef>> {
    const ids = [...ref.updated.map((u) => u.id), ...ref.created.map((c) => c.id)];
    const found = await this.docs(
      ids.flatMap((id) => [id, sanityDraftId(id)]),
      "reading the drafts to publish",
    );
    const mutations: SanityMutation[] = [];
    let slug: string | undefined;
    for (const id of ids) {
      const draft = found.get(sanityDraftId(id));
      if (!draft)
        throw new Error(
          `The Sanity draft for ${id} is gone (published or discarded by someone else), so nothing was published`,
        );
      const before = ref.updated.find((u) => u.id === id)?.before;
      const current = found.get(id);
      if (before && current?._rev !== before._rev) {
        throw new Error(
          `Sanity document ${id} was published by someone else after Autopilot Core drafted it, so nothing was published`,
        );
      }
      slug ??= slugValue(draft[this.slugField]);
      mutations.push({ createOrReplace: writable(draft, id) }, { delete: { id: sanityDraftId(id) } });
    }
    await this.mutate(mutations, "publishing the drafts");
    return { ref, slug };
  }

  protected async restore(ref: SanityRef): Promise<void> {
    const mutations: SanityMutation[] = ref.updated.map((u) => ({
      createOrReplace: writable(u.before, u.id),
    }));
    if (ref.created.length) {
      const found = await this.docs(
        ref.created.map((c) => c.id),
        "reading the documents to unpublish",
      );
      for (const c of ref.created) {
        const live = found.get(c.id);
        if (!live) continue;
        mutations.push({ createIfNotExists: writable(live, sanityDraftId(c.id)) }, { delete: { id: c.id } });
      }
    }
    await this.mutate(mutations, "restoring the previous revision");
  }
}
