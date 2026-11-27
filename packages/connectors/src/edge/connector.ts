// Edge layer connector (spec sections 7, 8 and 17) for locked builders: Base44, Wix, Squarespace, Framer.
// A Cloudflare Worker sits in front of the domain. Every change is a NEW Worker version uploaded without
// being deployed (the draft, with a version preview URL); publish deploys that version at 100% and makes
// sure the zone route points at the Worker; rollback redeploys the previous version; disable() removes the
// route so the original site is back instantly (the kill switch).
//
// ChangeRequest: kind "edge_config", payload EdgeConfigChange (below), merged into the config of the
// version that is deployed now. Each version's full config is kept in Workers KV under
// autopilot-edge/config/{versionId}, so later changes merge onto exactly what is live.
//
// Payload, EdgeConfigChange (all fields optional; null removes a setting so the origin answers again):
//   robotsTxt, llmsTxt, sitemapXml: string | null
//   redirects: EdgeRedirect[]            added, or replaced when `from` already has a redirect
//   removeRedirects: string[]            `from` paths to drop
//   headInjections: { [path]: HeadInjectionChange | null }   null drops every head change for the path
//     HeadInjectionChange: title, metaDescription, canonical (string | null), jsonLd: JsonLdBlock[]
//     (added or replaced by id), removeJsonLd: string[] (ids)
//   prerender: { enabled?: boolean, paths?: string[] }    paths replace the list
//   snapshots: { [path]: html }          pre rendered HTML for prerender paths, stored with this version
//
// Private paths (admin, login, leads and so on) are rejected in the sitemap, llms.txt, redirects, head
// changes and prerender paths. The edge layer never reads user, customer, order or lead data.
import { randomUUID } from "node:crypto";
import type { ChangeRequest, PreviewResult, PublishResult, SiteConnector } from "@autopilot/core";
import { stripDashes } from "@autopilot/core";
import {
  CF_SCRIPT_NOT_FOUND,
  CloudflareApiError,
  type CloudflareClient,
  type WorkerModule,
} from "./cloudflare";
import {
  EdgeConfigError,
  emptyEdgeConfig,
  generateWorkerSource,
  normalizeEdgePath,
  snapshotKey,
  type EdgeConfig,
  type EdgeRedirect,
  type JsonLdBlock,
} from "./worker-script";

export interface HeadInjectionChange {
  title?: string | null;
  metaDescription?: string | null;
  canonical?: string | null;
  jsonLd?: JsonLdBlock[];
  removeJsonLd?: string[];
}

export interface EdgeConfigChange {
  robotsTxt?: string | null;
  llmsTxt?: string | null;
  sitemapXml?: string | null;
  redirects?: EdgeRedirect[];
  removeRedirects?: string[];
  headInjections?: Record<string, HeadInjectionChange | null>;
  prerender?: { enabled?: boolean; paths?: string[] };
  snapshots?: Record<string, string>;
}

export interface EdgeLiveRef {
  versionId: string;
  /** Version that served traffic before publish; null when the Worker had never been deployed with a config. */
  previousVersionId: string | null;
  /** False when the domain was not routed through the Worker before publish: rollback then removes the route. */
  routeWasActive: boolean;
}

export interface EdgeConnectorConfig {
  cloudflare: CloudflareClient;
  /** Worker script name, one per site, for example autopilot-edge-studio-nord. */
  scriptName: string;
  /** Zone route pattern, for example studio-nord.com/*. */
  routePattern: string;
  /** Where the builder serves the site, for example https://studio-nord.base44.app. */
  origin: string;
  /** The public domain visitors use. */
  liveOrigin: string;
  /** Workers KV namespace for configs and prerender snapshots (bound to the Worker as SNAPSHOTS). */
  kvNamespaceId: string;
  compatibilityDate?: string;
  fetch?: typeof fetch;
}

const COMPATIBILITY_DATE = "2025-09-01";
const CHANGE_KEYS: Record<keyof EdgeConfigChange, true> = {
  robotsTxt: true,
  llmsTxt: true,
  sitemapXml: true,
  redirects: true,
  removeRedirects: true,
  headInjections: true,
  prerender: true,
  snapshots: true,
};
const CONFIG_KEY = (versionId: string) => `autopilot-edge/config/${versionId}`;

/** Merges a change into a config (pure). Revision goes up by one. Throws EdgeConfigError on unknown fields. */
export function mergeEdgeConfig(current: EdgeConfig, change: EdgeConfigChange): EdgeConfig {
  const unknown = Object.keys(change).filter((k) => !Object.hasOwn(CHANGE_KEYS, k));
  if (unknown.length)
    throw new EdgeConfigError(
      unknown.map((k) =>
        k === "origin" ? "The origin cannot be changed by a change request." : `Unknown edge setting ${k}.`,
      ),
    );
  const next = structuredClone(current);
  next.revision = current.revision + 1;
  const r = next.rules;
  for (const k of ["robotsTxt", "llmsTxt", "sitemapXml"] as const) {
    const v = change[k];
    if (v === null) delete r[k];
    else if (typeof v === "string") r[k] = v;
  }
  const drop = new Set(
    [...(change.removeRedirects ?? []), ...(change.redirects ?? []).map((d) => d.from)].map(
      normalizeEdgePath,
    ),
  );
  r.redirects = r.redirects.filter((d) => !drop.has(normalizeEdgePath(d.from)));
  r.redirects.push(...(change.redirects ?? []).map((d) => ({ from: d.from, to: d.to, status: d.status })));

  for (const [rawPath, inj] of Object.entries(change.headInjections ?? {})) {
    const path = normalizeEdgePath(rawPath);
    if (inj === null) {
      delete r.headInjections[path];
      continue;
    }
    const cur = r.headInjections[path] ?? {};
    for (const f of ["title", "metaDescription", "canonical"] as const) {
      const v = inj[f];
      if (v === null) delete cur[f];
      else if (typeof v === "string") cur[f] = v;
    }
    const replaced = new Set([...(inj.removeJsonLd ?? []), ...(inj.jsonLd ?? []).map((b) => b.id)]);
    const blocks = (cur.jsonLd ?? [])
      .filter((b) => !replaced.has(b.id))
      .concat(structuredClone(inj.jsonLd ?? []));
    if (blocks.length) cur.jsonLd = blocks;
    else delete cur.jsonLd;
    if (Object.keys(cur).length) r.headInjections[path] = cur;
    else delete r.headInjections[path];
  }

  if (change.prerender) {
    if (typeof change.prerender.enabled === "boolean") r.prerender.enabled = change.prerender.enabled;
    if (change.prerender.paths)
      r.prerender.paths = [...new Set(change.prerender.paths.map(normalizeEdgePath))];
  }
  return next;
}

export class EdgeConnector implements SiteConnector {
  readonly kind = "edge";
  readonly capabilities = {
    readPage: true,
    changeCode: false,
    changeContent: true,
    changeDb: false,
    preview: true,
    rollback: true,
  };

  constructor(private readonly cfg: EdgeConnectorConfig) {}

  private get cf() {
    return this.cfg.cloudflare;
  }

  private module(source: string): WorkerModule {
    return {
      source,
      compatibilityDate: this.cfg.compatibilityDate ?? COMPATIBILITY_DATE,
      bindings: [{ type: "kv_namespace", name: "SNAPSHOTS", namespace_id: this.cfg.kvNamespaceId }],
    };
  }

  async healthCheck() {
    const problems: string[] = [];
    const checks: [string, () => Promise<unknown>][] = [
      ["Cloudflare account", () => this.cf.workersSubdomain()],
      ["Cloudflare zone routes", () => this.cf.listRoutes()],
      ["Cloudflare edge storage", () => this.cf.kvGet(this.cfg.kvNamespaceId, "autopilot-edge/health")],
      [
        "Original site",
        async () => {
          const res = await (this.cfg.fetch ?? fetch)(this.cfg.origin, { redirect: "manual" });
          if (res.status >= 500) throw new Error(`the builder answered ${res.status}`);
        },
      ],
    ];
    for (const [label, check] of checks) {
      try {
        await check();
      } catch (e) {
        problems.push(`${label}: ${(e as Error).message}`);
      }
    }
    return { ok: problems.length === 0, problems };
  }

  /** Reads what visitors see through the domain (edge on or off). */
  async readPage(url: string) {
    const res = await (this.cfg.fetch ?? fetch)(url, { redirect: "follow" });
    return { html: await res.text(), source: "http" as const };
  }

  /** Creates the Worker with a pass through config the first time. Nothing is routed, so live is untouched. */
  private async ensureScript(): Promise<void> {
    try {
      await this.cf.listVersions(this.cfg.scriptName);
      return;
    } catch (e) {
      if (!(e instanceof CloudflareApiError && (e.codes.includes(CF_SCRIPT_NOT_FOUND) || e.status === 404)))
        throw e;
    }
    const base = emptyEdgeConfig(this.cfg.origin);
    await this.cf.uploadScript(this.cfg.scriptName, this.module(generateWorkerSource(base)));
    await this.cf.setScriptSubdomain(this.cfg.scriptName, { enabled: false, previewsEnabled: true });
    const id = await this.cf.activeVersionId(this.cfg.scriptName);
    if (!id) throw new Error("Cloudflare created the edge worker but reported no active version.");
    await this.cf.kvPut(this.cfg.kvNamespaceId, CONFIG_KEY(id), JSON.stringify(base));
  }

  private async configOf(versionId: string): Promise<EdgeConfig> {
    const raw = await this.cf.kvGet(this.cfg.kvNamespaceId, CONFIG_KEY(versionId));
    if (raw === null)
      throw new Error(
        `Edge worker version ${versionId} was not made by Autopilot Core, so its settings are unknown. Check the worker in Cloudflare before making changes.`,
      );
    return JSON.parse(raw) as EdgeConfig;
  }

  /** Config of the version deployed now (it serves visitors whenever the route is on). */
  async currentConfig(): Promise<EdgeConfig> {
    await this.ensureScript();
    const id = await this.cf.activeVersionId(this.cfg.scriptName);
    if (!id) throw new Error("The edge worker has no active version.");
    return this.configOf(id);
  }

  async applyChange(req: ChangeRequest): Promise<PreviewResult> {
    if (req.kind !== "edge_config") throw new Error(`The edge layer cannot apply ${req.kind} changes.`);
    const change = req.payload as EdgeConfigChange;
    if (!change || typeof change !== "object" || Array.isArray(change))
      throw new EdgeConfigError(["The change has no edge settings."]);
    const current = await this.currentConfig();
    const next = mergeEdgeConfig(current, change);
    const snapshots = Object.entries(change.snapshots ?? {}).map(
      ([p, html]) => [normalizeEdgePath(p), html] as const,
    );
    if (snapshots.length) {
      const allowed = new Set(next.rules.prerender.paths);
      const problems = snapshots.flatMap(([p, html]) => [
        ...(allowed.has(p) ? [] : [`The snapshot for ${p} is not on the prerender list.`]),
        ...(typeof html === "string" && html.trim() ? [] : [`The snapshot for ${p} is empty.`]),
      ]);
      if (problems.length) throw new EdgeConfigError(problems);
      // A fresh prefix per version keeps the live snapshots untouched until publish and lets rollback restore them exactly.
      next.rules.prerender.snapshotKeyPrefix = `autopilot-edge/snapshots/r${next.revision}-${randomUUID().slice(0, 8)}/`;
    }
    const source = generateWorkerSource(next); // validates before anything is written
    if (snapshots.length) {
      const given = new Map(snapshots);
      for (const path of next.rules.prerender.paths) {
        const html =
          given.get(path) ??
          (await this.cf.kvGet(
            this.cfg.kvNamespaceId,
            snapshotKey(current.rules.prerender.snapshotKeyPrefix, path),
          ));
        if (html !== null)
          await this.cf.kvPut(
            this.cfg.kvNamespaceId,
            snapshotKey(next.rules.prerender.snapshotKeyPrefix, path),
            html,
          );
      }
    }
    const version = await this.cf.uploadVersion(this.cfg.scriptName, this.module(source), {
      "workers/message": stripDashes(
        `Autopilot Core draft: ${req.titlePlain} (${req.agent}, issue ${req.issueId})`,
      ).slice(0, 1000),
      "workers/tag": `autopilot-r${next.revision}`,
    });
    await this.cf.kvPut(this.cfg.kvNamespaceId, CONFIG_KEY(version.id), JSON.stringify(next));
    return {
      draftRef: version.id,
      previewUrl: await this.cf.versionPreviewUrl(this.cfg.scriptName, version.id),
    };
  }

  private async ourRoutes() {
    return (await this.cf.listRoutes()).filter(
      (r) => r.pattern === this.cfg.routePattern && r.script === this.cfg.scriptName,
    );
  }

  async publish(draftRef: string): Promise<PublishResult> {
    const { scriptName } = this.cfg;
    const versions = await this.cf.listVersions(scriptName);
    if (!versions.some((v) => v.id === draftRef)) throw new Error(`Edge draft ${draftRef} does not exist.`);
    await this.configOf(draftRef);
    const previousVersionId = await this.cf.activeVersionId(scriptName);
    const routeWasActive = (await this.ourRoutes()).length > 0;
    const deployment = await this.cf.deployVersion(
      scriptName,
      draftRef,
      "Autopilot Core: publish approved edge change",
    );
    if (!routeWasActive) await this.cf.createRoute(this.cfg.routePattern, scriptName);
    const live: EdgeLiveRef = { versionId: draftRef, previousVersionId, routeWasActive };
    return { liveRef: JSON.stringify(live), url: this.cfg.liveOrigin, deployId: deployment.id };
  }

  async rollback(liveRef: string): Promise<void> {
    const live = JSON.parse(liveRef) as EdgeLiveRef;
    if (!live || typeof live.versionId !== "string")
      throw new Error("This is not an edge layer change reference.");
    if (live.previousVersionId)
      await this.cf.deployVersion(
        this.cfg.scriptName,
        live.previousVersionId,
        "Autopilot Core: roll back edge change",
      );
    if (!live.routeWasActive) await this.disable();
  }

  /** Kill switch: removes the route so every request goes straight to the original site. Safe to repeat. */
  async disable(): Promise<void> {
    for (const r of await this.ourRoutes()) await this.cf.deleteRoute(r.id);
  }
}
