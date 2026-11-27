// WordPress connector (spec section 8): the core REST API with an application password, plus the Autopilot
// helper plugin (packages/connectors/wordpress/plugin/autopilot-helper.php) for drafts of published items,
// SEO fields, JSON-LD, redirects, shareable previews and the change log.
//
// ChangeRequest.kind must be "content". Payload shapes (WordPressPayload):
//   { action: "update", type: "page" | "post", id?: number, slug?: string, title?, content?, seo? }
//       Edits an existing item. Live items get a pending draft in the helper plugin (WordPress core has no
//       draft for a published post); items that are not live are edited in place through core.
//   { action: "create_post", title, content, slug?, seo? }
//       Creates a post with status draft; publish() flips it to publish.
//   { action: "redirects", redirects: [{ from: "/old/", to: "/new/" }] }
//       Adds 301 redirects in the helper plugin, inactive until publish().
// seo = { title?, description?, schema? }: stored in post meta by the plugin and printed in wp_head.
//
// Every write is preceded by a snapshot (GET of the item and its SEO fields) kept in the draftRef, so
// rollback writes back exactly the fields the change touched. WordPress saves a revision on that write,
// so nothing is lost. Users and comments are never read or written.
import type { ChangeRequest, PreviewResult, PublishResult, SiteConnector } from "@autopilot/core";

export type WordPressItemType = "post" | "page";

export interface WordPressSeoFields {
  title?: string;
  description?: string;
  /** JSON-LD object or array printed in wp_head; null removes it. */
  schema?: Record<string, unknown> | Record<string, unknown>[] | null;
}

export type WordPressPayload =
  | {
      action: "update";
      type: WordPressItemType;
      id?: number;
      slug?: string;
      title?: string;
      content?: string;
      seo?: WordPressSeoFields;
    }
  | { action: "create_post"; title: string; content: string; slug?: string; seo?: WordPressSeoFields }
  | { action: "redirects"; redirects: { from: string; to: string }[] };

/** SEO fields as the helper plugin stores them. */
export interface WordPressSeoState {
  title: string;
  description: string;
  schema: Record<string, unknown> | Record<string, unknown>[] | null;
}

export interface WordPressDraftRef {
  action: WordPressPayload["action"];
  type: WordPressItemType;
  id?: number;
  /** helper: pending change held by the plugin while the item stays live; core: the item is not live. */
  mode?: "helper" | "core";
  pendingId?: string;
  /** Previous values of exactly the fields this change touches. */
  before?: { title?: string; content?: string; seo?: Partial<WordPressSeoState> };
  redirectIds?: number[];
}

export interface WordPressConnectorConfig {
  /** Public site origin, for example https://studio.example. */
  siteUrl: string;
  /** REST root; defaults to `${siteUrl}/wp-json`. */
  restRoot?: string;
  username: string;
  /** Application password from Users, Profile, Application Passwords (spaces allowed). */
  applicationPassword: string;
  fetchImpl?: typeof fetch;
}

interface WpItem {
  id: number;
  slug: string;
  status: string;
  type: string;
  link: string;
  title: { raw?: string; rendered: string };
  content: { raw?: string; rendered: string };
}

/** Basic auth header WordPress expects for application passwords: base64(user:app_password). */
export function wordpressAuthHeader(username: string, applicationPassword: string): string {
  return `Basic ${Buffer.from(`${username}:${applicationPassword}`, "utf8").toString("base64")}`;
}

const restBase = (t: WordPressItemType) => (t === "page" ? "pages" : "posts");

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

export class WordPressConnector implements SiteConnector {
  readonly kind = "wordpress";
  readonly capabilities = {
    readPage: true,
    changeCode: false,
    changeContent: true,
    changeDb: false,
    preview: true,
    rollback: true,
  };
  private readonly root: string;
  private readonly fetchImpl: typeof fetch;
  private readonly auth: string;

  constructor(cfg: WordPressConnectorConfig) {
    this.root = (cfg.restRoot ?? `${cfg.siteUrl.replace(/\/+$/, "")}/wp-json`).replace(/\/+$/, "");
    this.fetchImpl = cfg.fetchImpl ?? fetch;
    this.auth = wordpressAuthHeader(cfg.username, cfg.applicationPassword);
  }

  private async wp<T>(
    route: string,
    init: { method?: string; body?: unknown; query?: Record<string, string> } = {},
  ): Promise<T> {
    const url = new URL(`${this.root}/${route}`);
    for (const [k, v] of Object.entries(init.query ?? {})) url.searchParams.set(k, v);
    const res = await this.fetchImpl(url, {
      method: init.method ?? "GET",
      headers: {
        Authorization: this.auth,
        Accept: "application/json",
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      // Not JSON: handled below.
    }
    if (!res.ok) {
      const err = json && typeof json === "object" ? json : {};
      const detail = "message" in err && typeof err.message === "string" ? err.message : res.statusText;
      if ("code" in err && err.code === "rest_no_route" && route.startsWith("autopilot/")) {
        throw new Error(
          "The Autopilot helper plugin is not active on this WordPress site, so this change cannot be drafted",
        );
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          `WordPress refused the request (${res.status}): ${detail}. Check the application password and that the user can edit pages.`,
        );
      }
      throw new Error(`WordPress answered ${res.status} for ${route}: ${detail}`);
    }
    if (json === undefined) throw new Error(`WordPress sent a response for ${route} that is not JSON`);
    return json as T;
  }

  async healthCheck() {
    const problems: string[] = [];
    try {
      await this.wp<WpItem[]>("wp/v2/pages", { query: { per_page: "1", context: "edit" } });
    } catch (e) {
      problems.push(`WordPress REST API: ${(e as Error).message}`);
    }
    try {
      const s = await this.wp<{ version: string; can_edit_pages: boolean }>("autopilot/v1/status");
      if (!s.can_edit_pages) problems.push("The connected WordPress user cannot edit pages");
    } catch (e) {
      problems.push(`Autopilot helper plugin: ${(e as Error).message}`);
    }
    return { ok: problems.length === 0, problems };
  }

  async readPage(url: string) {
    const res = await this.fetchImpl(url);
    return { html: await res.text(), source: "http" as const };
  }

  private async findItem(type: WordPressItemType, id?: number, slug?: string): Promise<WpItem> {
    if (id !== undefined)
      return this.wp<WpItem>(`wp/v2/${restBase(type)}/${id}`, { query: { context: "edit" } });
    if (!slug) throw new Error(`A WordPress ${type} update needs an id or a slug`);
    const found = await this.wp<WpItem[]>(`wp/v2/${restBase(type)}`, {
      query: { slug, context: "edit", status: "publish,future,draft,pending,private" },
    });
    if (!found[0]) throw new Error(`No WordPress ${type} has the slug "${slug}"`);
    return found[0];
  }

  private async previewLink(id: number): Promise<string> {
    return (await this.wp<{ preview_url: string }>(`autopilot/v1/preview/${id}`, { method: "POST" }))
      .preview_url;
  }

  async applyChange(req: ChangeRequest): Promise<PreviewResult> {
    if (req.kind !== "content") throw new Error(`The WordPress connector cannot apply ${req.kind} changes`);
    const p = req.payload as WordPressPayload;
    switch (p.action) {
      case "update":
        return this.draftUpdate(p);
      case "create_post":
        return this.draftPost(p);
      case "redirects":
        return this.draftRedirects(p.redirects);
      default: {
        const unknownAction: never = p;
        throw new Error(`Unknown WordPress change action in ${JSON.stringify(unknownAction)}`);
      }
    }
  }

  private async draftUpdate(p: Extract<WordPressPayload, { action: "update" }>): Promise<PreviewResult> {
    const item = await this.findItem(p.type, p.id, p.slug);
    // Snapshot first: the previous value of every field this change touches.
    const before: NonNullable<WordPressDraftRef["before"]> = {};
    if (p.title !== undefined) before.title = item.title.raw ?? item.title.rendered;
    if (p.content !== undefined) before.content = item.content.raw ?? item.content.rendered;
    if (p.seo) {
      const s = await this.wp<WordPressSeoState>(`autopilot/v1/seo/${item.id}`);
      before.seo = {};
      if ("title" in p.seo) before.seo.title = s.title;
      if ("description" in p.seo) before.seo.description = s.description;
      if ("schema" in p.seo) before.seo.schema = s.schema;
    }
    const fields: { title?: string; content?: string } = {};
    if (p.title !== undefined) fields.title = p.title;
    if (p.content !== undefined) fields.content = p.content;
    const ref: WordPressDraftRef = { action: "update", type: p.type, id: item.id, before };

    if (item.status === "publish") {
      const d = await this.wp<{ id: string; preview_url: string }>("autopilot/v1/drafts", {
        method: "POST",
        body: { post_id: item.id, ...fields, ...(p.seo ? { seo: p.seo } : {}) },
      });
      return {
        previewUrl: d.preview_url,
        draftRef: JSON.stringify({ ...ref, mode: "helper", pendingId: d.id }),
      };
    }
    if (Object.keys(fields).length) {
      await this.wp(`wp/v2/${restBase(p.type)}/${item.id}`, { method: "PUT", body: fields });
    }
    if (p.seo) await this.wp(`autopilot/v1/seo/${item.id}`, { method: "POST", body: p.seo });
    return {
      previewUrl: await this.previewLink(item.id),
      draftRef: JSON.stringify({ ...ref, mode: "core" }),
    };
  }

  private async draftPost(p: Extract<WordPressPayload, { action: "create_post" }>): Promise<PreviewResult> {
    const created = await this.wp<WpItem>("wp/v2/posts", {
      method: "POST",
      body: { title: p.title, content: p.content, slug: p.slug ?? slugify(p.title), status: "draft" },
    });
    if (p.seo) await this.wp(`autopilot/v1/seo/${created.id}`, { method: "POST", body: p.seo });
    const ref: WordPressDraftRef = { action: "create_post", type: "post", id: created.id };
    return { previewUrl: await this.previewLink(created.id), draftRef: JSON.stringify(ref) };
  }

  private async draftRedirects(list: { from: string; to: string }[]): Promise<PreviewResult> {
    if (!list.length) throw new Error("A redirects change needs at least one redirect");
    for (const r of list) {
      if (!r.from.startsWith("/"))
        throw new Error(`Redirect source ${r.from} must be a path that starts with /`);
    }
    const existing = await this.wp<{ id: number; from: string }[]>("autopilot/v1/redirects");
    for (const r of list) {
      if (existing.some((e) => e.from === r.from)) {
        throw new Error(`A redirect from ${r.from} already exists; change it by hand or remove it first`);
      }
    }
    const ids: number[] = [];
    for (const r of list) {
      const made = await this.wp<{ id: number }>("autopilot/v1/redirects", {
        method: "POST",
        body: { from: r.from, to: r.to, active: false },
      });
      ids.push(made.id);
    }
    const ref: WordPressDraftRef = { action: "redirects", type: "page", redirectIds: ids };
    return { draftRef: JSON.stringify(ref) };
  }

  async publish(draftRef: string): Promise<PublishResult> {
    const ref = JSON.parse(draftRef) as WordPressDraftRef;
    if (ref.action === "redirects") {
      for (const id of ref.redirectIds ?? []) {
        await this.wp(`autopilot/v1/redirects/${id}`, { method: "POST", body: { active: true } });
      }
      return { liveRef: draftRef };
    }
    if (ref.id === undefined) throw new Error("This WordPress draft reference has no item id");
    if (ref.action === "create_post") {
      const item = await this.wp<WpItem>(`wp/v2/posts/${ref.id}`, {
        method: "PUT",
        body: { status: "publish" },
      });
      return { liveRef: draftRef, url: item.link };
    }
    if (ref.mode === "helper") {
      const applied = await this.wp<{ link: string }>(`autopilot/v1/drafts/${ref.pendingId}/apply`, {
        method: "POST",
      });
      return { liveRef: draftRef, url: applied.link };
    }
    // Item was not live: the edit is already saved and its status stays as the owner left it.
    const item = await this.findItem(ref.type, ref.id);
    return { liveRef: draftRef, url: item.link };
  }

  async rollback(liveRef: string): Promise<void> {
    const ref = JSON.parse(liveRef) as WordPressDraftRef;
    if (ref.action === "redirects") {
      for (const id of ref.redirectIds ?? [])
        await this.wp(`autopilot/v1/redirects/${id}`, { method: "DELETE" });
      return;
    }
    if (ref.id === undefined) throw new Error("This WordPress live reference has no item id");
    if (ref.action === "create_post") {
      // Never delete: the post goes back to draft.
      await this.wp(`wp/v2/posts/${ref.id}`, { method: "PUT", body: { status: "draft" } });
      return;
    }
    const b = ref.before ?? {};
    const fields: { title?: string; content?: string } = {};
    if (b.title !== undefined) fields.title = b.title;
    if (b.content !== undefined) fields.content = b.content;
    if (Object.keys(fields).length) {
      await this.wp(`wp/v2/${restBase(ref.type)}/${ref.id}`, { method: "PUT", body: fields });
    }
    if (b.seo) await this.wp(`autopilot/v1/seo/${ref.id}`, { method: "POST", body: b.seo });
  }
}
