// Shared base for the headless CMS connectors (spec section 8: API token per space; draft, then publish,
// then site rebuild hook; roll back from entry version history). Sanity, Contentful and Strapi each fill in
// draft, publish and restore; this base owns the parts that must behave the same everywhere:
// - drafts first: applyChange only ever writes drafts, publish() is the only way content goes live;
// - snapshot before every write: each draftRef carries the published values it replaces, so rollback
//   restores exactly what visitors saw;
// - the site rebuild hook runs after publish and after rollback, because static sites only show new
//   content after a rebuild;
// - never touch people data: content types that look like users, customers, orders or leads are refused.
//
// ChangeRequest.payload (kind "content") for every headless connector is `HeadlessChangePayload`:
//   { update?: [{ type?, id, fields }], create?: [{ type, fields }] }
// `fields` are plain field values; each connector maps them to its platform (see each connector's header).
import type { ChangeRequest, PreviewResult, PublishResult, SiteConnector } from "@autopilot/core";
import { classifyTable } from "../database/classify";

export interface HeadlessChangePayload {
  /** Existing, live entries. Only the named fields change; every other field keeps its value. */
  update?: { type?: string; id: string; fields: Record<string, unknown> }[];
  /** New entries, created as drafts and made live only by publish(). */
  create?: { type: string; fields: Record<string, unknown> }[];
}

export interface HeadlessBaseConfig {
  /** API token for this space or project, read from Vault by the worker. Never logged. */
  token: string;
  fetchImpl?: typeof fetch;
  /** Deploy hook the site rebuilds from (Vercel, Netlify, Cloudflare Pages). Called after publish and rollback. */
  rebuildHookUrl?: string;
  /** Public URL pattern for entries, for example "https://site.example/blog/{slug}". */
  urlPattern?: string;
  /** Field that holds the entry slug. Default "slug". */
  slugField?: string;
}

/** Plain English error from a CMS API answer. The token is never part of it. */
export class CmsApiError extends Error {
  override name = "CmsApiError";
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function detailOf(body: unknown): string {
  if (!body || typeof body !== "object") return typeof body === "string" ? body : "";
  const b = body as Record<string, unknown>;
  const err = b.error;
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    return String(e.description ?? e.message ?? "");
  }
  return String(b.message ?? err ?? "");
}

export function describeApiError(platform: string, status: number, body: unknown, what: string): string {
  const detail = detailOf(body).slice(0, 200);
  const tail = detail ? ` (${detail})` : "";
  switch (status) {
    case 401:
      return `${platform} rejected the API token while ${what}. Reconnect ${platform} with a fresh token.`;
    case 403:
      return `The ${platform} token is not allowed to ${what}. Give it content read and write access for this site${tail}.`;
    case 404:
      return `${platform} could not find what Autopilot Core needed while ${what}${tail}.`;
    case 409:
      return `${platform} reports that someone else changed this content at the same moment while ${what}${tail}. Nothing was overwritten; run the change again.`;
    case 429:
      return `${platform} asked Autopilot Core to slow down while ${what}. Try again in a minute.`;
    default:
      return `${platform} answered ${status} while ${what}${tail}.`;
  }
}

/** JSON request with a Bearer token and plain English errors. Returns null for empty bodies (204). */
export async function requestJson<T>(
  fetchImpl: typeof fetch,
  platform: string,
  token: string,
  url: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> },
  what: string,
): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        ...init.headers,
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (e) {
    throw new CmsApiError(
      `Autopilot Core could not reach ${platform} while ${what}: ${(e as Error).message}`,
      0,
    );
  }
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!res.ok) throw new CmsApiError(describeApiError(platform, res.status, body, what), res.status);
  return body as T;
}

/** Refuses content types that hold people or money (users, customers, orders, leads). */
export function assertContentType(platform: string, type: string): void {
  const label = classifyTable({ schema: "", name: type, columns: [] }).label;
  if (label === "user" || label === "lead" || label === "payment") {
    throw new Error(
      `${platform} type "${type}" looks like ${label} data, so Autopilot Core will not write to it`,
    );
  }
}

export interface HeadlessRefBase {
  platform: string;
}

/** What a platform publish step reports back: the updated ref and the slug of the first entry, if any. */
export interface PublishedDraft<Ref> {
  ref: Ref;
  slug?: string;
}

export abstract class HeadlessConnector<Ref extends HeadlessRefBase> implements SiteConnector {
  abstract readonly kind: string;
  readonly capabilities = {
    readPage: true,
    changeCode: false,
    changeContent: true,
    changeDb: false,
    preview: false,
    rollback: true,
  };
  /** Platform name used in plain English messages. */
  protected abstract readonly platform: string;

  constructor(private readonly baseCfg: HeadlessBaseConfig) {}

  protected get fetchImpl(): typeof fetch {
    return this.baseCfg.fetchImpl ?? fetch;
  }

  protected get slugField(): string {
    return this.baseCfg.slugField ?? "slug";
  }

  protected api<T>(
    url: string,
    init: { method?: string; body?: unknown; headers?: Record<string, string> },
    what: string,
  ): Promise<T> {
    return requestJson<T>(this.fetchImpl, this.platform, this.baseCfg.token, url, init, what);
  }

  /** A cheap authenticated read that proves the token and the space or project work. */
  protected abstract probe(): Promise<void>;
  /** Snapshots what will change, then writes drafts only. */
  protected abstract draft(payload: HeadlessChangePayload): Promise<Ref>;
  /** Makes the drafts in `ref` live. */
  protected abstract publishDraft(ref: Ref): Promise<PublishedDraft<Ref>>;
  /** Puts back the published values snapshotted in `ref` and takes new entries off the live site. */
  protected abstract restore(ref: Ref): Promise<void>;

  async healthCheck() {
    const problems: string[] = [];
    try {
      await this.probe();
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
      throw new Error(`The ${this.platform} connector only applies content changes, not ${req.kind} changes`);
    const p = (req.payload ?? {}) as HeadlessChangePayload;
    if (!p.update?.length && !p.create?.length)
      throw new Error(`The change has no ${this.platform} entries to update or create`);
    for (const c of p.create ?? []) assertContentType(this.platform, c.type);
    for (const u of p.update ?? []) if (u.type) assertContentType(this.platform, u.type);
    const ref = await this.draft(p);
    return { draftRef: JSON.stringify(ref) };
  }

  async publish(draftRef: string): Promise<PublishResult> {
    const { ref, slug } = await this.publishDraft(this.parse(draftRef));
    await this.rebuild("publishing");
    const url = slug && this.baseCfg.urlPattern ? this.baseCfg.urlPattern.replace("{slug}", slug) : undefined;
    return { liveRef: JSON.stringify(ref), url };
  }

  async rollback(liveRef: string): Promise<void> {
    await this.restore(this.parse(liveRef));
    await this.rebuild("rolling back");
  }

  private parse(ref: string): Ref {
    const r = JSON.parse(ref) as Ref;
    if (r.platform !== this.kind)
      throw new Error(`This reference belongs to ${r.platform}, not ${this.platform}`);
    return r;
  }

  private async rebuild(after: string): Promise<void> {
    if (!this.baseCfg.rebuildHookUrl) return;
    const res = await this.fetchImpl(this.baseCfg.rebuildHookUrl, { method: "POST" });
    if (!res.ok)
      throw new Error(
        `The site rebuild hook answered ${res.status} after ${after} in ${this.platform}, so the live site may still show the old content`,
      );
  }
}

/** Reads a slug stored as a string or as a Sanity style { current } object. */
export function slugValue(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "current" in v && typeof v.current === "string") return v.current;
  return undefined;
}

/** Shallow, key order independent equality for JSON field values. */
export function sameJson(a: unknown, b: unknown): boolean {
  return stable(a) === stable(b);
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}
