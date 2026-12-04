// Architect job (C02 programmatic pages, R007, T03). Entities come from confirmed facts holding lists
// (projects, products, locations) or, for T03, from one new row in a confirmed content table. Static sites get
// one HTML page per entity plus a sitemap update through a pull request; database sites get draft rows.
// Thin pages and near copies are never built: each one becomes an issue that says why.
import type { Fact } from "@autopilot/core";
import { cardMessage, effectiveTier, hasDashes, needsApproval } from "@autopilot/core";
import { projectKind, publicDir, type FixDraft } from "@autopilot/agents";
import {
  addToSitemap,
  entitiesFromFacts,
  entityBodyHtml,
  entityDescription,
  entityFromRow,
  entityJsonLd,
  entityTitle,
  originOf,
  planEntityPages,
  shellFrom,
  staticPages,
  thinEntity,
  type BlockedEntity,
  type Entity,
  type EntityPageInput,
} from "@autopilot/agents/build/index";
import { RULE_META_BY_ID } from "@autopilot/rules";
import type { JobContext } from "../../runtime/context";
import { Renderer } from "../../sense/lens";
import { databaseConnectorFor } from "../../ship/db-platform";
import { NotConnectedError, platformFor, type SitePlatform } from "../../ship/platform";
import { proposeCodeChange } from "./change-path";
import { contentRowReader, type ContentRowReader } from "./content-rows";

/** Most pages built in one run, so each pull request stays reviewable and the Judge run stays short. */
const MAX_PAGES_PER_RUN = 25;

type Ctx = JobContext & {
  site: NonNullable<JobContext["site"]>;
  emitter: NonNullable<JobContext["emitter"]>;
};

export async function architectJob(ctx: JobContext): Promise<Record<string, unknown>> {
  if (!ctx.site || !ctx.emitter) throw new Error("architect needs a site");
  const c = ctx as Ctx;
  const input = ctx.msg.input as { entity?: { table?: string; key?: unknown } };
  const { data: factRows } = await c.db
    .from("facts")
    .select("key, value, confirmed, source_url")
    .eq("site_id", c.site.id)
    .eq("confirmed", true);
  const facts = (factRows ?? []).map(
    (f) =>
      ({ key: f.key, value: f.value, confirmed: f.confirmed, sourceUrl: f.source_url ?? undefined }) as Fact,
  );
  const brand = String(facts.find((f) => f.key === "brand_name")?.value ?? c.site.name);
  if (input.entity?.table && input.entity.key !== undefined)
    return fromRow(c, input.entity.table, input.entity.key, brand);
  return fromFacts(c, facts, brand);
}

/** Every blocked entity becomes an R007 issue explaining why no page was built (one per entity, updated in place). */
async function recordBlocked(c: Ctx, blocked: BlockedEntity[]) {
  if (!blocked.length) return;
  const now = new Date().toISOString();
  const { error } = await c.db.from("issues").upsert(
    blocked.map((b) => ({
      site_id: c.site.id,
      rule_id: "R007",
      fingerprint: `R007:architect:${b.entity.group}:${b.entity.slug}`,
      severity: "low",
      title_plain: b.reasonPlain,
      evidence: {
        urls: [c.site.url],
        snippets: [{ label: "Why the page was not built", text: b.reasonPlain }],
        numbers: {
          uniqueFacts: b.uniqueFacts,
          ...(b.similarity !== undefined ? { similarity: b.similarity } : {}),
        },
        verified: true,
      },
      owner_agent: "Architect",
      status: "open",
      last_seen_at: now,
    })),
    { onConflict: "site_id,fingerprint" },
  );
  if (error) throw new Error(`could not record blocked pages: ${error.message}`);
  for (const b of blocked)
    await c.emitter.emit("Architect", "finding", cardMessage(b.reasonPlain, 230), {
      payload: { entity: b.entity.name, similar_to: b.similarTo ?? null },
    });
}

async function fromFacts(c: Ctx, facts: Fact[], brand: string): Promise<Record<string, unknown>> {
  const e = c.emitter;
  await e.status("Architect", "thinking", "Looking for projects, products and places without a page");
  const entities = entitiesFromFacts(facts);
  if (!entities.length) {
    await e.status("Architect", "idle", "No projects, products or places in your confirmed facts yet", {
      payload: { phase: "done" },
    });
    return { built: 0 };
  }
  let platform: SitePlatform | null = null;
  try {
    platform = await platformFor(c.db, c.site.id);
  } catch (err) {
    if (!(err instanceof NotConnectedError)) throw err;
  }
  if (platform) {
    const base = await platform.github.defaultBranch(platform.repo);
    const p = platform;
    const repo = {
      list: () => p.github.listFiles(p.repo, base),
      read: (path: string) => p.github.readFile(p.repo, path, base),
    };
    const files = await repo.list();
    if (projectKind(files) === "static") return staticBuild(c, platform, repo, files, entities, brand);
  }
  try {
    return await draftRows(c, await contentRowReader(c.db, c.site.id), entities, null, brand);
  } catch (err) {
    if (!(err instanceof NotConnectedError)) throw err;
    if (platform) {
      await e.status(
        "Architect",
        "blocked",
        "New pages for this kind of site need the coding agent or a connected content database",
        { blockedBy: "coding_agent" },
      );
      return { blocked: "coding_agent" };
    }
    await e.status("Courier", "blocked", "Connect GitHub so Courier can open pull requests", {
      blockedBy: "github",
    });
    return { blocked: "github" };
  }
}

async function staticBuild(
  c: Ctx,
  platform: SitePlatform,
  repo: { list(): Promise<string[]>; read(p: string): Promise<string | null> },
  files: string[],
  entities: Entity[],
  brand: string,
): Promise<Record<string, unknown>> {
  const e = c.emitter;
  const pub = publicDir("static", files);
  const origin = originOf(c.site.url);
  const existing = await staticPages(repo, files, pub);
  const plan = planEntityPages({
    entities,
    existing,
    files,
    pub,
    brand,
    origin,
    shell: shellFrom(await repo.read(`${pub}index.html`), c.site.language),
  });
  await recordBlocked(c, plan.blocked);
  const pages = plan.pages.slice(0, MAX_PAGES_PER_RUN);
  const summary = {
    built: pages.length,
    blocked: plan.blocked.map((b) => b.entity.name),
    skipped: plan.skipped.map((s) => s.name),
  };
  if (!pages.length) {
    await e.status(
      "Architect",
      "idle",
      plan.blocked.length
        ? `No new pages: ${plan.blocked.length} blocked as thin or near copies, see Issues`
        : "Every project, product and place already has a page",
      { payload: { phase: "done" } },
    );
    return summary;
  }
  const groups = [...new Set(pages.map((p) => p.entity.group))];
  await e.status(
    "Architect",
    "working",
    `Building ${pages.length} page${pages.length > 1 ? "s" : ""} from your confirmed facts`,
    { progress: 0.3 },
  );
  await e.status(
    "Marker",
    "idle",
    `${pages.length} page${pages.length > 1 ? "s" : ""} carry structured data`,
    { payload: { phase: "done" } },
  );
  const sitemapFile = `${pub}sitemap.xml`;
  const sitemap = addToSitemap(
    await repo.read(sitemapFile),
    pages.map((p) => origin + p.path),
    existing.map((p) => origin + p.path),
  );
  await e.status("Cartographer", "idle", "New pages added to the sitemap", { payload: { phase: "done" } });
  const draft: FixDraft = {
    agent: "Architect",
    ruleId: "R007",
    ruleName: RULE_META_BY_ID.R007?.name ?? "R007",
    tier: "amber",
    titlePlain:
      pages.length === 1
        ? `Build a page for ${pages[0]!.entity.name}`
        : `Build ${pages.length} pages for your ${groups.join(" and ")}`,
    whyPlain: `People search for each of your ${groups.join(" and ")} by name, but they had no page of their own. Each new page uses only your confirmed facts (a fact table, breadcrumb and structured data) and links back to its parent page.${plan.blocked.length ? ` ${plan.blocked.length} more were not built because they would be thin or near copies; see Issues.` : ""}`,
    files: [
      ...pages.map((p) => ({ path: p.file, content: p.html })),
      { path: sitemapFile, content: sitemap },
    ],
  };
  const { data: issue } = await c.db
    .from("issues")
    .select("id, evidence")
    .eq("site_id", c.site.id)
    .eq("rule_id", "R007")
    .in("status", ["open", "regressed"])
    .not("fingerprint", "like", "R007:architect:%")
    .limit(1)
    .maybeSingle();
  const renderer = new Renderer();
  try {
    const res = await proposeCodeChange(c, platform, renderer, {
      draft,
      issueId: issue?.id ?? null,
      evidence: issue?.evidence ?? { urls: pages.map((p) => origin + p.path), verified: false },
      expectVisualChange: true,
      payload: { entities: pages.map((p) => p.path) },
    });
    await e.status(
      "Architect",
      "idle",
      res.outcome === "judge_failed"
        ? "The Judge stopped the new pages, see the pull request"
        : `${pages.length} new page${pages.length > 1 ? "s" : ""} ready for review`,
      { payload: { phase: "done", fix_id: res.fixId } },
    );
    return { ...summary, fix_id: res.fixId, outcome: res.outcome };
  } finally {
    await renderer.close();
  }
}

/** Database sites: one draft row per entity in the confirmed pages table (publish flag off), then the approval gate. */
async function draftRows(
  c: Ctx,
  reader: ContentRowReader,
  entities: Entity[],
  sourceTable: string | null,
  brand: string,
): Promise<Record<string, unknown>> {
  const { db, emitter: e, site } = c;
  let fixId: string | null = null;
  const db2 = await databaseConnectorFor(db, c.storage, site.id, () => fixId);
  const target = db2.tables.find((t) => t.table !== sourceTable && t.slugColumn);
  if (!target) {
    await e.status(
      "Architect",
      "blocked",
      "Confirm a content table for pages, with a slug column, in Connections",
      { blockedBy: "database" },
    );
    return { blocked: "database" };
  }
  const blocked: BlockedEntity[] = [];
  const ready: Entity[] = [];
  for (const entity of entities) {
    const thin = thinEntity(entity, entities, "Add more details to the item first.");
    if (thin) blocked.push(thin);
    else if (!(await reader.readBy(target.table, target.slugColumn!, entity.slug))) ready.push(entity);
  }
  await recordBlocked(c, blocked);
  const batch = ready.slice(0, MAX_PAGES_PER_RUN);
  if (!batch.length) {
    await e.status(
      "Architect",
      "idle",
      blocked.length
        ? "No new page: the item is too thin to build, see Issues"
        : "Every item already has a page",
      { payload: { phase: "done" } },
    );
    return { built: 0, blocked: blocked.map((b) => b.entity.name) };
  }
  const origin = originOf(site.url);
  const urlFor = (en: Entity) =>
    target.urlPattern ? target.urlPattern.replace("{slug}", en.slug) : `${origin}/${en.group}/${en.slug}`;
  const rows = batch.map((entity) => {
    const pageInput: EntityPageInput = {
      entity,
      brand,
      origin,
      path: new URL(urlFor(entity)).pathname,
      parent: { path: "/", label: "Home" },
      shell: shellFrom(null, site.language),
    };
    const description = entityDescription(entity, brand);
    return {
      [target.slugColumn!]: entity.slug,
      title: entityTitle(entity, brand),
      description,
      body: entityBodyHtml(pageInput, false),
      jsonld: entityJsonLd(pageInput, description)[0],
    };
  });
  const checks = [
    { name: "No dashes", passed: rows.every((r) => !hasDashes(`${r.title} ${r.description} ${r.body}`)) },
    { name: "Has a body", passed: rows.every((r) => String(r.body).length > 80) },
    {
      name: "Title length",
      passed: rows.every((r) => String(r.title).length >= 10 && String(r.title).length <= 70),
    },
  ];
  const passed = checks.every((x) => x.passed);
  await e.status(
    "Judge",
    passed ? "idle" : "error",
    passed
      ? "The new pages passed the copy checks"
      : `The new pages failed: ${checks
          .filter((x) => !x.passed)
          .map((x) => x.name)
          .join(", ")}`,
  );
  if (!passed) return { judge: checks };
  const tier = effectiveTier("amber", site);
  const title =
    batch.length === 1
      ? `Build a page for ${batch[0]!.name}`
      : `Build ${batch.length} pages from your database`;
  const urls = batch.map(urlFor);
  const { data: fix, error } = await db
    .from("fixes")
    .insert({
      site_id: site.id,
      agent: "Architect",
      tier,
      mode: "database",
      status: "drafting",
      kind: "db_rows",
      title_plain: title,
      why_plain:
        "Each item gets its own page built only from its own data, so people searching for it by name find you.",
      payload: { urls, source_table: sourceTable },
    })
    .select("id")
    .single();
  if (error) throw new Error(`could not record the change: ${error.message}`);
  fixId = fix.id as string;
  await e.status("Courier", "working", "Saving the new pages as drafts in your database");
  const preview = await db2.connector.applyChange({
    siteId: site.id,
    issueId: "",
    agent: "Architect",
    tier,
    titlePlain: title,
    whyPlain: "",
    evidence: { urls, verified: true },
    kind: "db_rows",
    payload: { table: target.table, insert: rows },
  });
  const status = needsApproval(tier, site) ? "awaiting_approval" : "approved";
  await db
    .from("fixes")
    .update({
      status,
      payload: { urls, source_table: sourceTable, draftRef: preview.draftRef },
      before_metrics: { paths: urls.map((u) => new URL(u).pathname) },
      judge_report: { passed, checks },
    })
    .eq("id", fixId);
  if (status === "awaiting_approval") {
    await db.from("approvals").insert({ site_id: site.id, fix_id: fixId, channel: "dashboard" });
    await e.emit("Courier", "waiting_approval", `Draft saved, waiting for your approval: ${title}`, {
      state: "waiting_approval",
      payload: { fix_id: fixId },
    });
  } else {
    await db.rpc("request_job", {
      _site: site.id,
      _job_type: "publish",
      _input: { fix_id: fixId },
      _idempotency_key: `publish-${fixId}`,
    });
  }
  await e.status("Architect", "idle", `${batch.length} draft page${batch.length > 1 ? "s" : ""} saved`, {
    payload: { phase: "done", fix_id: fixId },
  });
  return { built: batch.length, fix_id: fixId, status, blocked: blocked.map((b) => b.entity.name) };
}

/** T03: one new row in a confirmed content table becomes a draft page. */
async function fromRow(c: Ctx, table: string, key: unknown, brand: string): Promise<Record<string, unknown>> {
  const e = c.emitter;
  await e.status("Architect", "thinking", "Reading the new item from your database");
  let reader: ContentRowReader;
  try {
    reader = await contentRowReader(c.db, c.site.id);
  } catch (err) {
    if (!(err instanceof NotConnectedError)) throw err;
    await e.status("Courier", "blocked", err.message, { blockedBy: "database" });
    return { blocked: "database" };
  }
  const cfg = reader.table(table);
  if (!cfg) {
    await e.status(
      "Architect",
      "blocked",
      "That table is not a confirmed content table, so Architect will not read it",
      { blockedBy: "database" },
    );
    return { blocked: "not_content" };
  }
  const row = await reader.readRow(table, key);
  const entity = row ? entityFromRow(table, row, cfg) : null;
  if (!entity) {
    await e.status(
      "Architect",
      "idle",
      row
        ? "The new item has no name, so there is nothing to build a page for"
        : "That item is no longer in your database",
      { payload: { phase: "done" } },
    );
    return { built: 0 };
  }
  return draftRows(c, reader, [entity], table, brand);
}
