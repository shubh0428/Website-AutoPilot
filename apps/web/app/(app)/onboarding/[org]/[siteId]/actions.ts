"use server";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseConnector } from "@autopilot/connectors/database/connector";
import { classifyTable, scopedRoleSql, type TableClass } from "@autopilot/connectors/database/classify";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { isPrivateIp } from "@/lib/scan";
import { factKey } from "@/components/facts/fact-format";
import { adminSite } from "../../_lib/guard";
import { FIRST_FIX_RULES, LAST_STEP, jobKey, wizardPath } from "../../_lib/steps";
import type { KeyKind, MarkKind, MappedTable, TableChoice } from "@/components/onboarding/types";

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };

const WIZARD = "/onboarding/[org]/[siteId]/[step]";
const refresh = () => revalidatePath(WIZARD, "page");

type Sb = SupabaseClient;

/** Queues a job through the request_job RPC (RLS checks the role). Returns a plain error or null. */
async function queue(sb: Sb, siteId: string, type: string, input: Record<string, unknown>, key: string) {
  const { error } = await sb.rpc("request_job", {
    _site: siteId,
    _job_type: type,
    _input: input,
    _idempotency_key: key,
  });
  if (!error) return null;
  if (error.code === "P0001") return "Autopilot is paused for this site (kill switch is on).";
  if (error.code === "42501") return "Only owners, admins and approvers can start agent work.";
  return "The job could not be queued. Try again.";
}

// ---------------------------------------------------------------------------------------------------------
// Moving through the wizard
// ---------------------------------------------------------------------------------------------------------

/** Saves the next step and goes there. Keys and confirmations never block it. */
export async function advance(org: string, siteId: string, from: number): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const next = Math.min(LAST_STEP, Math.max(1, from + 1));
  const sb = await supabaseServer();
  if (next > g.ctx.step) {
    const { error } = await sb.from("sites").update({ onboarding_step: next }).eq("id", siteId);
    if (error) return { ok: false, error: "Your progress could not be saved. Try again." };
  }
  // Ledger reads the scanned pages for facts to confirm in step 5; Oracle runs the first AI panel in step 6.
  if (next === 5) {
    const { count } = await sb
      .from("facts")
      .select("id", { count: "exact", head: true })
      .eq("site_id", siteId);
    if (!count) await queue(sb, siteId, "ledger", {}, jobKey.ledger(siteId));
  }
  if (next === 6) await queue(sb, siteId, "oracle_panel", {}, jobKey.oracle(siteId));
  redirect(wizardPath(org, siteId, next));
}

export async function rerunScan(org: string, siteId: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  const err = await queue(sb, siteId, "full_scan", {}, `${jobKey.scan(siteId)}-${Date.now()}`);
  if (err) return { ok: false, error: err };
  refresh();
  return { ok: true, message: "Full scan queued." };
}

// ---------------------------------------------------------------------------------------------------------
// Step 3: stack
// ---------------------------------------------------------------------------------------------------------

const stackField = z
  .string()
  .trim()
  .max(60)
  .transform((s) => (s ? s.toLowerCase() : null));
const stackSchema = z.object({
  host: stackField,
  framework: stackField,
  cms: stackField,
  database: stackField,
  builder: stackField,
  cdn: stackField,
});

/** "This is right" (no edits) or saves the owner's corrections. Confirmed stacks are never overwritten by scans. */
export async function confirmStack(
  org: string,
  siteId: string,
  edits: Record<string, string> | null,
): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  let row: Record<string, unknown> = { site_id: siteId, confirmed: true };
  if (edits) {
    const parsed = stackSchema.safeParse(edits);
    if (!parsed.success) return { ok: false, error: "Keep each field under 60 characters." };
    // A field the owner typed is certain.
    const confidence = Object.fromEntries(
      Object.entries(parsed.data)
        .filter(([, v]) => v)
        .map(([k]) => [k, 1]),
    );
    row = { ...row, ...parsed.data, confidence, evidence: { confirmed_by: "owner" } };
  }
  const { error } = await sb.from("site_stack").upsert(row, { onConflict: "site_id" });
  if (error) return { ok: false, error: "The stack could not be saved. Try again." };
  refresh();
  return { ok: true, message: "Stack confirmed." };
}

// ---------------------------------------------------------------------------------------------------------
// Step 4: keys
// ---------------------------------------------------------------------------------------------------------

const req = (msg: string) => z.string().trim().min(1, msg).max(500);
const opt = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((s) => s || undefined);
const httpsUrl = (msg: string) =>
  z
    .string()
    .trim()
    .max(500)
    .refine((s) => {
      try {
        const u = new URL(s);
        return u.protocol === "https:" || (u.protocol === "http:" && process.env.ALLOW_LOCAL_SCANS === "1");
      } catch {
        return false;
      }
    }, msg);
const optUrl = (msg: string) =>
  z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((s) => s || undefined)
    .pipe(httpsUrl(msg).optional());
const urlPattern = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((s) => s || undefined)
  .refine(
    (s) => !s || s.includes("{slug}"),
    "The URL pattern needs {slug}, like https://site.com/blog/{slug}.",
  );
const headless = {
  rebuild_hook_url: optUrl("The rebuild hook must be a full https address."),
  url_pattern: urlPattern,
  slug_field: opt,
};

interface KeySpec {
  type: string;
  schema: z.ZodType<Record<string, unknown>>;
  /** Which parsed field is the secret. It goes to Vault only, never to meta. */
  secret: string;
  meta: (v: Record<string, unknown>, site: { url: string; domain: string }) => Record<string, unknown>;
}

const strip = (v: Record<string, unknown>, secret: string) =>
  Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== secret && x !== undefined));

const KEY_SPECS: Record<KeyKind, KeySpec> = {
  vercel: {
    type: "vercel",
    schema: z.object({
      token: req("Paste the Vercel token."),
      project_id: req("Add the Vercel project id. It starts with prj_."),
      team_id: opt,
    }),
    secret: "token",
    meta: (v) => strip(v, "token"),
  },
  wordpress: {
    type: "wordpress",
    schema: z.object({
      site_url: httpsUrl("Use the full address of your WordPress site."),
      username: req("Add the WordPress user name."),
      app_password: req("Paste the application password."),
      rest_root: optUrl("The REST address must be a full https address."),
    }),
    secret: "app_password",
    meta: (v) => strip(v, "app_password"),
  },
  shopify: {
    type: "shopify",
    schema: z.object({
      shop: z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/, "Use your store's myshopify.com address."),
      token: req("Paste the Admin API access token."),
      storefront_origin: optUrl("The storefront must be a full https address."),
    }),
    secret: "token",
    meta: (v) => strip(v, "token"),
  },
  webflow: {
    type: "webflow",
    schema: z.object({
      token: req("Paste the Webflow API token."),
      site_id: req("Add the Webflow site id."),
    }),
    secret: "token",
    meta: (v) => strip(v, "token"),
  },
  sanity: {
    type: "sanity",
    schema: z.object({
      token: req("Paste the Sanity API token."),
      project_id: req("Add the Sanity project id."),
      dataset: req("Add the dataset name, often production."),
      ...headless,
    }),
    secret: "token",
    meta: (v) => strip(v, "token"),
  },
  contentful: {
    type: "contentful",
    schema: z.object({
      token: req("Paste the Contentful management token."),
      space_id: req("Add the Contentful space id."),
      environment_id: opt,
      locale: opt,
      ...headless,
    }),
    secret: "token",
    meta: (v) => strip(v, "token"),
  },
  strapi: {
    type: "strapi",
    schema: z.object({
      token: req("Paste the Strapi API token."),
      api_base: httpsUrl("Use the full address of your Strapi server."),
      collections: req("List the content collections, like articles, pages.").transform((s) =>
        s
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean),
      ),
      strapi_version: z.enum(["4", "5"]).default("5").transform(Number),
      ...headless,
    }),
    secret: "token",
    meta: (v) => strip(v, "token"),
  },
  // One shape for every assistant: a single key, kept in the vault, with the last four characters
  // left in the open so an owner can tell which key they pasted without us showing the key.
  ai_openai: {
    type: "ai_openai",
    schema: z.object({ api_key: req("Paste the OpenAI API key.") }),
    secret: "api_key",
    meta: (v) => ({ last4: String(v.api_key).slice(-4) }),
  },
  ai_anthropic: {
    type: "ai_anthropic",
    schema: z.object({ api_key: req("Paste the Anthropic API key.") }),
    secret: "api_key",
    meta: (v) => ({ last4: String(v.api_key).slice(-4) }),
  },
  ai_gemini: {
    type: "ai_gemini",
    schema: z.object({ api_key: req("Paste the Gemini API key.") }),
    secret: "api_key",
    meta: (v) => ({ last4: String(v.api_key).slice(-4) }),
  },
  ai_perplexity: {
    type: "ai_perplexity",
    schema: z.object({ api_key: req("Paste the Perplexity API key.") }),
    secret: "api_key",
    meta: (v) => ({ last4: String(v.api_key).slice(-4) }),
  },
  serp: {
    type: "serp",
    schema: z.object({
      login: req("Add the DataForSEO login."),
      password: req("Paste the DataForSEO password."),
    }),
    secret: "password",
    // The login is not a secret and is needed beside the password, so it stays readable.
    meta: (v) => ({ login: String(v.login) }),
  },
  bing: {
    type: "bing",
    schema: z.object({ api_key: req("Paste the Bing Webmaster API key.") }),
    secret: "api_key",
    meta: (_v, site) => ({ site_url: site.url }),
  },
  edge: {
    type: "edge",
    schema: z.object({
      token: req("Paste the Cloudflare API token."),
      account_id: req("Add the Cloudflare account id."),
      zone_id: req("Add the zone id of your domain."),
      kv_namespace_id: req("Add the Workers KV namespace id."),
      route_pattern: req("Add the route, like example.com/*."),
      origin: httpsUrl("Add the address your builder serves the site from."),
    }),
    secret: "token",
    meta: (v, site) => ({
      ...strip(v, "token"),
      script_name: `autopilot-edge-${site.domain.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`.slice(0, 63),
    }),
  },
};

/** Stores one client key in Supabase Vault (service role RPC) and saves only its id on the connection. */
async function vault(siteId: string, type: string, secret: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin().rpc("store_secret", {
    _name: `site_${siteId}_${type}`,
    _secret: secret,
    _description: `${type} key for site ${siteId}`,
  });
  return error || typeof data !== "string" ? null : data;
}

async function saveConnection(
  siteId: string,
  type: string,
  row: { status: string; meta: Record<string, unknown>; vault_secret_id?: string },
): Promise<ActionResult> {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("connections")
    .upsert(
      { site_id: siteId, type, ...row, last_checked_at: new Date().toISOString() },
      { onConflict: "site_id,type" },
    )
    .select("id");
  if (error || !data?.length) return { ok: false, error: "The connection could not be saved. Try again." };
  refresh();
  return { ok: true };
}

export async function saveKey(
  org: string,
  siteId: string,
  kind: KeyKind,
  values: Record<string, string>,
): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const spec = KEY_SPECS[kind];
  if (!spec) return { ok: false, error: "Unknown key." };
  const parsed = spec.schema.safeParse(values);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the fields." };
  const secret = parsed.data[spec.secret];
  if (typeof secret !== "string" || !secret) return { ok: false, error: "The key is missing." };
  const id = await vault(siteId, spec.type, secret);
  if (!id) return { ok: false, error: "The key could not be stored in the vault. Try again." };
  const res = await saveConnection(siteId, spec.type, {
    status: "connected",
    vault_secret_id: id,
    meta: spec.meta(parsed.data, g.ctx.site),
  });
  return res.ok
    ? { ok: true, message: "Key stored in the vault. It never reaches your browser again." }
    : res;
}

const MARK_SPECS: Record<MarkKind, z.ZodType<Record<string, unknown>>> = {
  gsc: z.object({ property: req("Add the Search Console property, like sc-domain:example.com.") }),
  ga4: z.object({
    property_id: z
      .string()
      .trim()
      .regex(/^\d{4,15}$/, "The GA4 property id is a number."),
  }),
  gbp: z.object({ account_id: opt, location_id: opt }),
};

/** "I added it": the client gave our service account access. Radar checks it right away (Search Console, GA4). */
export async function markAdded(
  org: string,
  siteId: string,
  kind: MarkKind,
  values: Record<string, string>,
): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const parsed = MARK_SPECS[kind]?.safeParse(values);
  if (!parsed?.success) return { ok: false, error: parsed?.error.issues[0]?.message ?? "Check the fields." };
  const res = await saveConnection(siteId, kind, {
    status: "connecting",
    meta: Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)),
  });
  if (!res.ok) return res;
  // Business Profile has no Radar check yet; Search Console and GA4 are verified by Radar's first pull, so
  // run it now instead of waiting for the daily run (which skips sites with autopilot off).
  if (kind === "gsc" || kind === "ga4") {
    const failure = await queue(
      await supabaseServer(),
      siteId,
      "radar",
      { reason: "verify_connection", kind },
      `radar-verify-${siteId}-${kind}-${Math.floor(Date.now() / 60_000)}`,
    );
    if (failure) return { ok: true, message: `Saved. ${failure} The card updates after the next check.` };
    return {
      ok: true,
      message:
        "Thanks. Radar is checking the access now. This card turns Connected in about a minute, or tells you what is missing.",
    };
  }
  return {
    ok: true,
    message: "Thanks. We will check this access when Google approves our access to Business Profile.",
  };
}

export async function saveGithubRepo(org: string, siteId: string, repo: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const m = repo
    .trim()
    .replace(/^https:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .match(/^([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})$/);
  if (!m) return { ok: false, error: "Use owner/name, like studionord/website." };
  const sb = await supabaseServer();
  const { data: conn } = await sb
    .from("connections")
    .select("status, meta")
    .eq("site_id", siteId)
    .eq("type", "github")
    .maybeSingle();
  if (!conn?.meta?.installation_id) return { ok: false, error: "Install the GitHub App first." };
  const res = await saveConnection(siteId, "github", {
    status: conn.status === "connecting" ? "connecting" : "connected",
    meta: { ...conn.meta, owner: m[1], repo: m[2] },
  });
  return res.ok ? { ok: true, message: `Pull requests will go to ${m[1]}/${m[2]}.` } : res;
}

// ---------------------------------------------------------------------------------------------------------
// Step 4: database (map first, write later: spec section 11)
// ---------------------------------------------------------------------------------------------------------

const DB_TIMEOUT_MS = 15_000;
const DB_UNREACHABLE =
  "We could not read your database with that connection string. Check the host, user and password, and that it accepts connections from outside.";

/** Refuses local and private network hosts (unless local scans are allowed in tests). */
async function publicDbHost(connectionString: string): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(connectionString);
  } catch {
    return "That does not look like a connection string. It starts with postgresql://.";
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:")
    return "Only Postgres databases (Supabase, Neon, RDS and similar) can be connected here.";
  if (process.env.ALLOW_LOCAL_SCANS === "1") return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || isPrivateIp(host))
    return "Use your database's public address, not a local one.";
  if (isIP(host)) return null;
  try {
    const addrs = await lookup(host, { all: true });
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address)))
      return "Use your database's public address, not a local one.";
  } catch {
    return "We could not find that database host. Check the address.";
  }
  return null;
}

/** Table and column names only, never rows. */
async function describeTables(connectionString: string, schemas: string[]): Promise<TableClass[] | null> {
  const timeout = Promise.withResolvers<never>();
  const timer = setTimeout(() => timeout.reject(new Error("timeout")), DB_TIMEOUT_MS);
  try {
    const tables = await Promise.race([
      DatabaseConnector.describe(connectionString, schemas),
      timeout.promise,
    ]);
    return tables.map(classifyTable);
  } catch {
    // The driver error can echo parts of the connection string: never pass it on or log it.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const schemasSchema = z
  .string()
  .trim()
  .max(200)
  .transform((s) =>
    (s || "public")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  )
  .pipe(
    z.array(z.string().regex(/^[a-z_][a-z0-9_$]{0,62}$/i, "Schema names are letters, numbers and _.")).min(1),
  );

export type TablesResult = { ok: true; tables: MappedTable[] } | { ok: false; error: string };

async function withSavedMap(siteId: string, tables: TableClass[]): Promise<MappedTable[]> {
  const sb = await supabaseServer();
  const { data } = await sb
    .from("db_table_map")
    .select("table_name, label, confirmed, meta")
    .eq("site_id", siteId);
  const saved = new Map((data ?? []).map((r) => [r.table_name as string, r]));
  return tables.map((t) => {
    const s = saved.get(t.table);
    const meta: Record<string, unknown> = s?.meta ?? {};
    const str = (k: string) => {
      const v = meta[k];
      return typeof v === "string" ? v : "";
    };
    return {
      ...t,
      label: (s?.label as TableClass["label"]) ?? t.label,
      confirmed: Boolean(s?.confirmed),
      key: str("key") || (t.columns.includes("id") ? "id" : ""),
      publishColumn:
        str("publishColumn") || (t.columns.find((c) => /^(is_)?(published|public|live)$/i.test(c)) ?? ""),
      slugColumn: str("slugColumn") || (t.columns.includes("slug") ? "slug" : ""),
      urlPattern: str("urlPattern"),
    };
  });
}

export async function connectDatabase(
  org: string,
  siteId: string,
  input: { connectionString: string; schemas: string },
): Promise<TablesResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const conn = input.connectionString.trim();
  const schemas = schemasSchema.safeParse(input.schemas);
  if (!schemas.success) return { ok: false, error: schemas.error.issues[0]?.message ?? "Check the schemas." };
  const hostError = await publicDbHost(conn);
  if (hostError) return { ok: false, error: hostError };
  const tables = await describeTables(conn, schemas.data);
  if (!tables) return { ok: false, error: DB_UNREACHABLE };
  const id = await vault(siteId, "database", conn);
  if (!id) return { ok: false, error: "The connection string could not be stored in the vault. Try again." };
  const sb = await supabaseServer();
  const { data: existing } = await sb
    .from("connections")
    .select("meta")
    .eq("site_id", siteId)
    .eq("type", "database")
    .maybeSingle();
  const saved = await saveConnection(siteId, "database", {
    status: "connected",
    vault_secret_id: id,
    meta: { ...(existing?.meta ?? {}), schemas: schemas.data, live_origin: g.ctx.site.url },
  });
  if (!saved.ok) return saved;
  return { ok: true, tables: await withSavedMap(siteId, tables) };
}

/** Reads the table list again with the stored connection string (server side only). */
async function storedTables(siteId: string): Promise<TableClass[] | null> {
  const sb = await supabaseServer();
  const { data: conn } = await sb
    .from("connections")
    .select("vault_secret_id, meta")
    .eq("site_id", siteId)
    .eq("type", "database")
    .maybeSingle();
  if (!conn?.vault_secret_id) return null;
  const { data: secret } = await supabaseAdmin().rpc("read_secret", { _id: conn.vault_secret_id });
  if (typeof secret !== "string" || !secret) return null;
  const schemas = Array.isArray(conn.meta?.schemas) ? (conn.meta.schemas as string[]) : ["public"];
  return describeTables(secret, schemas);
}

export async function readDatabaseTables(org: string, siteId: string): Promise<TablesResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const tables = await storedTables(siteId);
  if (!tables) return { ok: false, error: DB_UNREACHABLE };
  return { ok: true, tables: await withSavedMap(siteId, tables) };
}

const LABELS = ["content", "user", "lead", "payment", "system"] as const;

export async function saveTableMap(
  org: string,
  siteId: string,
  choices: TableChoice[],
): Promise<{ ok: true; sql: string } | { ok: false; error: string }> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  // The map is checked against the real tables and columns, not what the browser sent.
  const tables = await storedTables(siteId);
  if (!tables) return { ok: false, error: DB_UNREACHABLE };
  const byName = new Map(tables.map((t) => [t.table, t]));
  const rows = [];
  const content: string[] = [];
  for (const c of choices) {
    const t = byName.get(c.table);
    if (!t) return { ok: false, error: `${c.table} is no longer in your database. Read the tables again.` };
    if (!(LABELS as readonly string[]).includes(c.label)) return { ok: false, error: "Unknown table label." };
    let meta: Record<string, unknown> = {};
    if (c.label === "content") {
      if (!t.columns.includes(c.key)) return { ok: false, error: `Pick the key column for ${c.table}.` };
      if (!t.columns.includes(c.publishColumn))
        return { ok: false, error: `Pick the column that makes a row public for ${c.table}.` };
      if (c.slugColumn && !t.columns.includes(c.slugColumn))
        return { ok: false, error: `Pick a slug column that exists in ${c.table}.` };
      if (c.urlPattern && !/^https?:\/\/\S+\{slug\}/.test(c.urlPattern))
        return {
          ok: false,
          error: `The URL pattern for ${c.table} needs {slug}, like https://site.com/blog/{slug}.`,
        };
      meta = { key: c.key, publishColumn: c.publishColumn };
      if (c.slugColumn) meta.slugColumn = c.slugColumn;
      if (c.urlPattern) meta.urlPattern = c.urlPattern;
      // Which column holds each part of a post. Every site names these differently, so the real column
      // names are recorded here and a part with no column is simply not written later.
      const pick = (...names: string[]) => names.find((n) => t.columns.includes(n));
      meta.columns = {
        title: pick("title", "name", "heading"),
        description: pick("seo_description", "description", "excerpt", "summary", "meta_description"),
        body: pick("content", "body", "body_html", "html", "post_content"),
        jsonld: pick("jsonld", "json_ld", "schema", "structured_data"),
        imageUrl: pick("cover_image", "image_url", "image", "featured_image", "hero_image"),
        imageAlt: pick("image_alt", "cover_image_alt", "alt_text", "image_alt_text"),
      };
      content.push(t.table);
    }
    rows.push({
      site_id: siteId,
      table_name: t.table,
      label: c.label,
      columns: t.columns,
      reason: c.label === t.label ? t.reason : "set by you",
      confirmed: true,
      meta,
    });
  }
  const sb = await supabaseServer();
  const { error } = await sb.from("db_table_map").upsert(rows, { onConflict: "site_id,table_name" });
  if (error) return { ok: false, error: "The table map could not be saved. Try again." };
  refresh();
  return { ok: true, sql: scopedRoleSql("autopilot_content", content) };
}

// ---------------------------------------------------------------------------------------------------------
// Step 5: facts, brand kit, approver, competitors
// ---------------------------------------------------------------------------------------------------------

export async function setFactConfirmed(
  org: string,
  siteId: string,
  factId: string,
  confirmed: boolean,
): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("facts")
    .update({
      confirmed,
      confirmed_by: confirmed ? g.ctx.userId : null,
      confirmed_at: confirmed ? new Date().toISOString() : null,
    })
    .eq("id", factId)
    .eq("site_id", siteId)
    .select("id");
  if (error || !data?.length) return { ok: false, error: "The fact could not be saved. Try again." };
  refresh();
  return { ok: true };
}

export async function addFact(
  org: string,
  siteId: string,
  input: { label: string; value: string },
): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const key = factKey(input.label);
  if (!key) return { ok: false, error: "Give the fact a name, like Opening hours." };
  const value = input.value.trim();
  if (!value || value.length > 500) return { ok: false, error: "A fact needs a value under 500 characters." };
  const sb = await supabaseServer();
  const { error } = await sb.from("facts").insert({
    site_id: siteId,
    key,
    value,
    confirmed: true,
    confirmed_by: g.ctx.userId,
    confirmed_at: new Date().toISOString(),
  });
  if (error)
    return {
      ok: false,
      error:
        error.code === "23505" ? "A fact with that name already exists." : "The fact could not be added.",
    };
  refresh();
  return { ok: true, message: "Fact added and confirmed." };
}

export async function readFacts(org: string, siteId: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  const err = await queue(sb, siteId, "ledger", {}, `${jobKey.ledger(siteId)}-${Date.now()}`);
  if (err) return { ok: false, error: err };
  refresh();
  return { ok: true, message: "Ledger is reading your pages for facts." };
}

const hex = z
  .string()
  .trim()
  .regex(/^(#[0-9a-f]{6})?$/i, "Colours are written like #1F6FEB.");

export async function saveBrandKit(
  org: string,
  siteId: string,
  input: { primary: string; secondary: string; bannedClaims: string },
): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const colours = z.object({ primary: hex, secondary: hex }).safeParse(input);
  if (!colours.success) return { ok: false, error: colours.error.issues[0]?.message ?? "Check the colours." };
  const banned = input.bannedClaims
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 50);
  if (banned.some((b) => b.length > 200))
    return { ok: false, error: "Keep each banned claim under 200 characters." };
  const sb = await supabaseServer();
  const colors = Object.fromEntries(Object.entries(colours.data).filter(([, v]) => v));
  const { error } = await sb
    .from("brand_kits")
    .upsert({ site_id: siteId, colors, banned_claims: banned }, { onConflict: "site_id" });
  if (error) return { ok: false, error: "The brand kit could not be saved. Try again." };
  refresh();
  return { ok: true, message: "Brand kit saved. Judge checks every change against it." };
}

/** The approver is an existing member (viewers are promoted to approver) or a new invite. */
export async function saveApprover(org: string, siteId: string, email: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const clean = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) return { ok: false, error: "Enter a full email address." };
  const sb = await supabaseServer();
  const { data: members } = await sb.rpc("org_member_emails", { _org: g.ctx.org.id });
  const member = ((members ?? []) as { user_id: string; email: string; role: string }[]).find(
    (m) => m.email.toLowerCase() === clean,
  );
  let invited = false;
  if (member) {
    if (member.role === "viewer") {
      const { error } = await sb
        .from("org_members")
        .update({ role: "approver" })
        .eq("org_id", g.ctx.org.id)
        .eq("user_id", member.user_id);
      if (error) return { ok: false, error: "That member could not be made an approver. Try again." };
    }
  } else {
    const { error } = await sb
      .from("org_invites")
      .insert({ org_id: g.ctx.org.id, email: clean, role: "approver", invited_by: g.ctx.userId });
    if (error && error.code !== "23505")
      return { ok: false, error: "The invite could not be saved. Try again." };
    invited = true;
  }
  const res = await saveConnection(siteId, "email", {
    status: "connected",
    meta: { approver: clean, invited },
  });
  if (!res.ok) return res;
  return {
    ok: true,
    message: invited
      ? `Invite saved. ${clean} becomes the approver after signing in with that email.`
      : `${clean} will approve Amber and Red changes.`,
  };
}

export async function addCompetitor(
  org: string,
  siteId: string,
  input: { name: string; domain: string },
): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const name = input.name.trim();
  let domain = input.domain.trim().toLowerCase();
  try {
    domain = new URL(/^https?:\/\//.test(domain) ? domain : `https://${domain}`).hostname.replace(
      /^www\./,
      "",
    );
  } catch {
    domain = "";
  }
  if (!domain.includes(".")) return { ok: false, error: "Add the competitor's website, like rival.com." };
  const sb = await supabaseServer();
  const { error } = await sb
    .from("competitors")
    .insert({ site_id: siteId, name: (name || domain).slice(0, 120), domain, source: "user" });
  if (error)
    return {
      ok: false,
      error:
        error.code === "23505"
          ? "That competitor is already on the list."
          : "The competitor could not be added.",
    };
  refresh();
  return { ok: true };
}

export async function removeCompetitor(org: string, siteId: string, id: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("competitors")
    .delete()
    .eq("id", id)
    .eq("site_id", siteId)
    .select("id");
  if (error || !data?.length) return { ok: false, error: "The competitor could not be removed. Try again." };
  refresh();
  return { ok: true };
}

// ---------------------------------------------------------------------------------------------------------
// Steps 6 to 8
// ---------------------------------------------------------------------------------------------------------

export async function runOraclePanel(org: string, siteId: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  // Shown when no panel ran yet or the last one failed, so a fresh key starts a new run.
  const err = await queue(sb, siteId, "oracle_panel", {}, `${jobKey.oracle(siteId)}-${Date.now()}`);
  if (err) return { ok: false, error: err };
  refresh();
  return { ok: true, message: "AI answers panel queued." };
}

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/** Queues a fix for the top 3 open Green or Amber problems that have an automatic fix. */
export async function startFixing(org: string, siteId: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  const [{ data: issues }, { data: overrides }] = await Promise.all([
    sb
      .from("issues")
      .select("id, rule_id, severity, rules(default_tier)")
      .eq("site_id", siteId)
      .in("status", ["open", "regressed"])
      .in("rule_id", [...FIRST_FIX_RULES])
      .limit(500),
    sb.from("rule_overrides").select("rule_id, tier, enabled").eq("site_id", siteId),
  ]);
  const ov = new Map((overrides ?? []).map((o) => [o.rule_id as string, o]));
  const picked = (issues ?? [])
    .filter((i) => {
      const o = ov.get(i.rule_id as string);
      const rule: unknown = i.rules;
      const base =
        rule && typeof rule === "object" && "default_tier" in rule && typeof rule.default_tier === "string"
          ? rule.default_tier
          : "red";
      const tier = (o?.tier as string | null) ?? base;
      return o?.enabled !== false && (tier === "green" || tier === "amber");
    })
    .sort((a, b) => (SEVERITY_RANK[a.severity as string] ?? 9) - (SEVERITY_RANK[b.severity as string] ?? 9))
    .slice(0, 3);
  if (!picked.length) return { ok: false, error: "No open problem has an automatic fix right now." };
  for (const i of picked) {
    const err = await queue(sb, siteId, "fix", { issue_id: i.id }, jobKey.fix(i.id as string));
    if (err) return { ok: false, error: err };
  }
  refresh();
  return {
    ok: true,
    message: `${picked.length} ${picked.length === 1 ? "fix" : "fixes"} queued. You approve each one before it goes live.`,
  };
}

export async function turnAutopilotOn(org: string, siteId: string): Promise<ActionResult> {
  const g = await adminSite(org, siteId);
  if (!g.ok) return g;
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("sites")
    .update({
      autopilot_enabled: true,
      status: g.ctx.site.kill_switch ? "paused" : "autopilot",
      onboarding_step: LAST_STEP,
      onboarding_done_at: g.ctx.doneAt ?? new Date().toISOString(),
    })
    .eq("id", siteId)
    .select("id");
  if (error || !data?.length) return { ok: false, error: "Autopilot could not be turned on. Try again." };
  revalidatePath("/[org]/sites/[siteId]", "layout");
  refresh();
  return { ok: true, message: "Autopilot is on." };
}
