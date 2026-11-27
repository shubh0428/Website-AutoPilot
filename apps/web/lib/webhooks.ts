// Webhooks (spec section 14 implementation): each provider route verifies the signature, maps the payload
// to a site, writes an `events` row (deduplicated by delivery id) and queues the job with request_job.
// 401 on a bad signature, 202 when a job is queued, 200 when the delivery is ignored.
//
// Signatures:
// - GitHub: x-hub-signature-256, HMAC SHA256 of the body with GITHUB_APP_WEBHOOK_SECRET.
// - Vercel: x-vercel-signature, HMAC SHA1 of the body with VERCEL_WEBHOOK_SECRET.
// - Database or CMS, CRM and the Vercel log drain: a per site token in the URL, `?site=<id>&token=<t>`.
//   Only sha256(token) is stored, in the site's connection row (meta.webhook_token_sha256); the
//   token is shown once when the connection is set up (newWebhookToken). The log drain additionally
//   checks x-vercel-signature (HMAC SHA1) when VERCEL_LOG_DRAIN_SECRET is set.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOTS } from "@autopilot/core";
import { isPrivatePath } from "@autopilot/rules";

type Db = SupabaseClient;

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const queued = (body: Record<string, unknown>) => json(202, { status: "queued", ...body });
const ignored = (reason: string) => json(200, { status: "ignored", reason });
const unauthorized = () => json(401, { error: "The signature does not match." });

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** Constant time comparison of two hex or text strings. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function signGithub(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function signVercel(body: string, secret: string): string {
  return createHmac("sha1", secret).update(body).digest("hex");
}

/** A new per site webhook token: give `token` to the client once, store only `sha256`. */
export function newWebhookToken(): { token: string; sha256: string } {
  const token = randomBytes(24).toString("base64url");
  return { token, sha256: sha256Hex(token) };
}

const hashContact = (s: string) => sha256Hex(s.trim().toLowerCase());
const maskEmail = (email: string) => `${email.charAt(0)}***@${email.split("@")[1] ?? ""}`;
const maskPhone = (phone: string) => `***${phone.replace(/\D/g, "").slice(-3)}`;

/** Inserts the events row once per dedupe key; false when this delivery was already received. */
async function recordEvent(
  db: Db,
  row: { siteId: string; source: string; type: string; payload: Record<string, unknown>; dedupe: string },
): Promise<string | null> {
  const { data, error } = await db
    .from("events")
    .upsert(
      {
        site_id: row.siteId,
        source: row.source,
        type: row.type,
        payload: row.payload,
        dedupe_key: row.dedupe,
      },
      { onConflict: "dedupe_key", ignoreDuplicates: true },
    )
    .select("id");
  if (error) throw new Error(`events insert failed: ${error.message}`);
  return (data?.[0]?.id as string | undefined) ?? null;
}

type Queued = { runId: string } | { error: string };

async function requestJob(
  db: Db,
  siteId: string,
  jobType: string,
  input: Record<string, unknown>,
  key: string,
): Promise<Queued> {
  const { data, error } = await db.rpc("request_job", {
    _site: siteId,
    _job_type: jobType,
    _input: input,
    _idempotency_key: key,
  });
  return error ? { error: error.message } : { runId: data as string };
}

async function markProcessed(db: Db, eventId: string) {
  await db.from("events").update({ processed: true }).eq("id", eventId);
}

/**
 * T01: the client's own deploy went live. Queue the re-scan and the T05 check, which compares pages that
 * answered 200 before this deploy (captured now) with what they answer after the scan.
 */
async function clientDeploy(
  db: Db,
  siteId: string,
  source: "github" | "vercel",
  sha: string,
  eventId: string,
): Promise<Queued> {
  const { data: pages } = await db
    .from("pages")
    .select("url")
    .eq("site_id", siteId)
    .eq("status_code", 200)
    .limit(1000);
  const scan = await requestJob(
    db,
    siteId,
    "full_scan",
    { reason: "client_deploy", incremental: true, sha, event_id: eventId },
    `t01-scan-${sha}`,
  );
  if ("error" in scan) return scan;
  const baseline = (pages ?? []).map((p) => String(p.url));
  const check = await requestJob(
    db,
    siteId,
    "webhook",
    { check: "T05", scan_run: scan.runId, event_id: eventId, source, baseline },
    `t05-${sha}`,
  );
  if ("error" in check) return check;
  await markProcessed(db, eventId);
  return { runId: scan.runId };
}

// ---------------------------------------------------------------------------------------------------------
// GitHub: push to the default branch (T01) and pull requests from the client's developers (T02, C11).
// ---------------------------------------------------------------------------------------------------------

interface GithubPayload {
  ref?: string;
  after?: string;
  deleted?: boolean;
  action?: string;
  number?: number;
  head_commit?: { message?: string } | null;
  sender?: { type?: string };
  repository?: { name?: string; default_branch?: string; owner?: { login?: string; name?: string } };
  pull_request?: { number: number; head: { ref: string; sha: string }; base: { ref: string } };
}

export async function handleGithubWebhook(
  db: Db,
  req: Request,
  secret = process.env.GITHUB_APP_WEBHOOK_SECRET,
): Promise<Response> {
  if (!secret)
    return json(503, { error: "GitHub webhooks are not set up: GITHUB_APP_WEBHOOK_SECRET is missing." });
  const raw = await req.text();
  if (!safeEqual(req.headers.get("x-hub-signature-256") ?? "", signGithub(raw, secret)))
    return unauthorized();
  const event = req.headers.get("x-github-event") ?? "";
  const delivery = req.headers.get("x-github-delivery") ?? sha256Hex(raw);
  let p: GithubPayload;
  try {
    p = JSON.parse(raw) as GithubPayload;
  } catch {
    return json(400, { error: "The body is not JSON." });
  }
  const owner = p.repository?.owner?.login ?? p.repository?.owner?.name;
  const repo = p.repository?.name;
  if (!owner || !repo) return ignored(`No repository in the ${event || "unknown"} event`);

  let kind: "deploy" | "pr";
  if (event === "push") {
    if (p.deleted || !p.after || /^0+$/.test(p.after)) return ignored("Branch deleted");
    if (p.ref !== `refs/heads/${p.repository?.default_branch}`)
      return ignored("Push to a branch other than the default branch");
    if (p.sender?.type === "Bot" || /autopilot\//i.test(p.head_commit?.message ?? ""))
      return ignored("Autopilot's own change");
    kind = "deploy";
  } else if (event === "pull_request") {
    if (!p.pull_request || !["opened", "synchronize", "reopened"].includes(p.action ?? ""))
      return ignored(`Pull request ${p.action ?? "event"} is not checked`);
    if (p.pull_request.head.ref.startsWith("autopilot/")) return ignored("Autopilot's own pull request");
    kind = "pr";
  } else return ignored(`GitHub ${event || "event"} is not used`);

  const { data: conns } = await db
    .from("connections")
    .select("site_id")
    .eq("type", "github")
    .eq("meta->>owner", owner)
    .eq("meta->>repo", repo);
  if (!conns?.length) return ignored(`No site is connected to ${owner}/${repo}`);

  const runs: string[] = [];
  const problems: string[] = [];
  for (const c of conns) {
    const siteId = String(c.site_id);
    if (kind === "deploy") {
      const eventId = await recordEvent(db, {
        siteId,
        source: "github",
        type: "client_deploy",
        payload: { repo: `${owner}/${repo}`, ref: p.ref, sha: p.after },
        dedupe: `github:${delivery}:${siteId}`,
      });
      if (!eventId) continue;
      const r = await clientDeploy(db, siteId, "github", p.after!, eventId);
      if ("error" in r) problems.push(r.error);
      else runs.push(r.runId);
    } else {
      const pr = p.pull_request!;
      const eventId = await recordEvent(db, {
        siteId,
        source: "github",
        type: "pull_request",
        payload: { repo: `${owner}/${repo}`, pr_number: pr.number, head_sha: pr.head.sha, action: p.action },
        dedupe: `github:${delivery}:${siteId}`,
      });
      if (!eventId) continue;
      const r = await requestJob(
        db,
        siteId,
        "pr_guard",
        { pr_number: pr.number, head_sha: pr.head.sha, event_id: eventId },
        `pr-guard-${pr.number}-${pr.head.sha}`,
      );
      if ("error" in r) problems.push(r.error);
      else {
        runs.push(r.runId);
        await markProcessed(db, eventId);
      }
    }
  }
  if (runs.length) return queued({ runs });
  return ignored(problems[0] ?? "Already received");
}

// ---------------------------------------------------------------------------------------------------------
// Vercel: a production deployment succeeded (T01).
// ---------------------------------------------------------------------------------------------------------

interface VercelPayload {
  id?: string;
  type?: string;
  payload?: {
    target?: string | null;
    projectId?: string;
    project?: { id?: string };
    deployment?: {
      id?: string;
      url?: string;
      target?: string | null;
      meta?: { githubCommitSha?: string; githubCommitRef?: string };
    };
  };
}

export async function handleVercelWebhook(
  db: Db,
  req: Request,
  secret = process.env.VERCEL_WEBHOOK_SECRET,
): Promise<Response> {
  if (!secret)
    return json(503, { error: "Vercel webhooks are not set up: VERCEL_WEBHOOK_SECRET is missing." });
  const raw = await req.text();
  if (!safeEqual(req.headers.get("x-vercel-signature") ?? "", signVercel(raw, secret))) return unauthorized();
  let p: VercelPayload;
  try {
    p = JSON.parse(raw) as VercelPayload;
  } catch {
    return json(400, { error: "The body is not JSON." });
  }
  if (p.type !== "deployment.succeeded" && p.type !== "deployment.ready")
    return ignored(`Vercel ${p.type ?? "event"} is not used`);
  const d = p.payload?.deployment;
  const target = p.payload?.target ?? d?.target;
  if (target !== "production") return ignored("Not a production deployment");
  const projectId = p.payload?.project?.id ?? p.payload?.projectId;
  if (!projectId || !d?.id) return ignored("No project or deployment in the event");
  if (d.meta?.githubCommitRef?.startsWith("autopilot/")) return ignored("Autopilot's own change");

  const { data: conns } = await db
    .from("connections")
    .select("site_id")
    .eq("type", "vercel")
    .eq("meta->>project_id", projectId);
  if (!conns?.length) return ignored("No site is connected to this Vercel project");
  const runs: string[] = [];
  const problems: string[] = [];
  for (const c of conns) {
    const siteId = String(c.site_id);
    // Courier records its own deploys; those are watched by Sentinel already.
    const { count: own } = await db
      .from("deploys")
      .select("id", { count: "exact", head: true })
      .eq("site_id", siteId)
      .eq("deployment_id", d.id);
    if (own) continue;
    const sha = d.meta?.githubCommitSha ?? d.id;
    const eventId = await recordEvent(db, {
      siteId,
      source: "vercel",
      type: "client_deploy",
      payload: { project_id: projectId, deployment_id: d.id, url: d.url ?? null, sha },
      dedupe: `vercel:${p.id ?? d.id}:${siteId}`,
    });
    if (!eventId) continue;
    const r = await clientDeploy(db, siteId, "vercel", sha, eventId);
    if ("error" in r) problems.push(r.error);
    else runs.push(r.runId);
  }
  if (runs.length) return queued({ runs });
  return ignored(problems[0] ?? "Already received or Autopilot's own deploy");
}

// ---------------------------------------------------------------------------------------------------------
// Per site token routes: database or CMS (T03), CRM (C07, C09), Vercel log drain (C05).
// ---------------------------------------------------------------------------------------------------------

const CMS_TYPES = ["database", "wordpress", "shopify", "webflow", "sanity", "contentful", "strapi"];

/** The connection whose stored token hash matches `?site=<id>&token=<t>`, or null. */
async function connectionForToken(
  db: Db,
  req: Request,
  types: string[],
): Promise<{ siteId: string; type: string } | null> {
  const u = new URL(req.url);
  const site = u.searchParams.get("site") ?? "";
  const token = u.searchParams.get("token") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(site) || !token) return null;
  const { data } = await db.from("connections").select("type, meta").eq("site_id", site).in("type", types);
  const want = sha256Hex(token);
  const hit = (data ?? []).find((c) => {
    const stored = (c.meta as { webhook_token_sha256?: unknown } | null)?.webhook_token_sha256;
    return typeof stored === "string" && safeEqual(stored, want);
  });
  return hit ? { siteId: site, type: String(hit.type) } : null;
}

export async function handleDatabaseWebhook(db: Db, req: Request): Promise<Response> {
  const conn = await connectionForToken(db, req, CMS_TYPES);
  if (!conn) return unauthorized();
  const body = (await req.json().catch(() => null)) as {
    table?: unknown;
    row_key?: unknown;
    key?: unknown;
    event?: unknown;
    delivery_id?: unknown;
  } | null;
  const table = typeof body?.table === "string" ? body.table.trim() : "";
  const keyRaw = body?.row_key ?? body?.key;
  const key = typeof keyRaw === "string" || typeof keyRaw === "number" ? String(keyRaw) : "";
  if (!table || !key) return json(400, { error: "Send {table, row_key} for the new row." });
  if (body?.event !== undefined && body.event !== "insert" && body.event !== "created")
    return ignored("Only new rows start a page build");
  const delivery =
    req.headers.get("x-autopilot-delivery") ??
    (typeof body?.delivery_id === "string" ? body.delivery_id : null);
  const eventId = await recordEvent(db, {
    siteId: conn.siteId,
    source: conn.type === "database" ? "database" : "cms",
    type: "row_added",
    payload: { table, key },
    dedupe: delivery ? `db:${conn.siteId}:${delivery}` : `db:${conn.siteId}:${table}:${key}`,
  });
  if (!eventId) return ignored("Already received");
  const r = await requestJob(
    db,
    conn.siteId,
    "architect",
    { entity: { table, key }, event_id: eventId, trigger: "T03" },
    `t03-${table}-${key}`,
  );
  if ("error" in r) return ignored(r.error);
  await markProcessed(db, eventId);
  return queued({ runs: [r.runId] });
}

/** Where a lead came from, without any personal data: a path, a channel and a source host. */
export function leadOrigin(body: Record<string, unknown>): {
  landing_page: string | null;
  channel: string;
  source: string | null;
} {
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  let landing: string | null = null;
  const lp = str(body.landing_page);
  if (lp) {
    try {
      landing = new URL(lp, "https://x.invalid").pathname; // drop query and fragment, which can carry personal data
    } catch {
      landing = null;
    }
  }
  let source = str(body.utm_source) ?? str(body.source);
  const ref = str(body.referrer);
  if (!source && ref) {
    try {
      source = new URL(ref).hostname.replace(/^www\./, "");
    } catch {
      source = null;
    }
  }
  const medium = str(body.channel) ?? str(body.utm_medium);
  const channel = (medium ?? (source ? "referral" : "direct"))
    .toLowerCase()
    .replace(/\s+/g, "_")
    .slice(0, 40);
  return { landing_page: landing, channel, source: source ? source.toLowerCase().slice(0, 120) : null };
}

export async function handleCrmWebhook(db: Db, req: Request): Promise<Response> {
  const conn = await connectionForToken(db, req, ["crm"]);
  if (!conn) return unauthorized();
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return json(400, { error: "The body is not JSON." });
  const delivery =
    req.headers.get("x-autopilot-delivery") ??
    (typeof body.id === "string" || typeof body.id === "number" ? String(body.id) : null);
  const type = body.type;

  if (type === "lead") {
    // C07: only the landing page, channel and source are kept; names, emails and phones are dropped here.
    const origin = leadOrigin(body);
    const eventId = await recordEvent(db, {
      siteId: conn.siteId,
      source: "crm",
      type: "lead_received",
      payload: origin,
      dedupe: `crm:${conn.siteId}:${delivery ?? sha256Hex(JSON.stringify(origin) + Date.now())}`,
    });
    if (!eventId) return ignored("Already received");
    const { error } = await db.from("lead_attribution").insert({ site_id: conn.siteId, ...origin });
    if (error) return json(500, { error: "Could not record the lead source." });
    await markProcessed(db, eventId);
    return json(202, { status: "recorded" });
  }

  if (type === "deal_closed") {
    // C09: the review request is drafted by Herald from a hash and a masked label, never the contact itself.
    const email = typeof body.email === "string" && body.email.includes("@") ? body.email : null;
    const phone =
      typeof body.phone === "string" && /\d{6,}/.test(body.phone.replace(/\D/g, "")) ? body.phone : null;
    if (!email && !phone) return ignored("The closed deal has no email or phone to ask for a review");
    const contact = email ?? phone!;
    const deal = {
      contact_hash: hashContact(contact),
      contact_label: email ? maskEmail(email) : maskPhone(phone!),
      channel: email ? "email" : "whatsapp",
    };
    const ref = delivery ?? deal.contact_hash;
    const eventId = await recordEvent(db, {
      siteId: conn.siteId,
      source: "crm",
      type: "deal_closed",
      payload: { contact_label: deal.contact_label, channel: deal.channel },
      dedupe: `crm:${conn.siteId}:deal:${ref}`,
    });
    if (!eventId) return ignored("Already received");
    const r = await requestJob(
      db,
      conn.siteId,
      "herald",
      { deal_closed: deal, event_id: eventId },
      `c09-${sha256Hex(ref).slice(0, 32)}`,
    );
    if ("error" in r) return ignored(r.error);
    await markProcessed(db, eventId);
    return queued({ runs: [r.runId] });
  }
  return ignored(`CRM event ${typeof type === "string" ? type : "without a type"} is not used`);
}

// ---------------------------------------------------------------------------------------------------------
// C05: Vercel log drain. Counts crawler hits per bot, page and day into bot_visits.
// ---------------------------------------------------------------------------------------------------------

// Longest tokens first, so "Claude-SearchBot" is not taken for a shorter token.
const BOT_TOKENS = [...BOTS].map((b) => b.token).sort((a, b) => b.length - a.length);

export function botFor(userAgent: string): string | null {
  const ua = userAgent.toLowerCase();
  return BOT_TOKENS.find((t) => ua.includes(t.toLowerCase())) ?? null;
}

interface LogLine {
  path?: string;
  userAgent?: string | string[];
  timestamp?: number | string;
  statusCode?: number;
  proxy?: { path?: string; userAgent?: string | string[]; timestamp?: number | string; statusCode?: number };
}

/** NDJSON or a JSON array, the two formats Vercel log drains send. */
export function parseLogDrain(raw: string): LogLine[] {
  const text = raw.trim();
  if (!text) return [];
  if (text.startsWith("[")) {
    try {
      return JSON.parse(text) as LogLine[];
    } catch {
      return [];
    }
  }
  return text.split("\n").flatMap((l) => {
    try {
      return l.trim() ? [JSON.parse(l) as LogLine] : [];
    } catch {
      return [];
    }
  });
}

/** Hits per (date, bot, path) in one batch of log lines. */
export function countBotHits(
  lines: LogLine[],
): Map<string, { date: string; bot: string; path: string; hits: number }> {
  const out = new Map<string, { date: string; bot: string; path: string; hits: number }>();
  for (const l of lines) {
    const uaRaw = l.proxy?.userAgent ?? l.userAgent;
    const ua = Array.isArray(uaRaw) ? uaRaw.join(" ") : (uaRaw ?? "");
    const bot = ua ? botFor(ua) : null;
    const rawPath = l.proxy?.path ?? l.path;
    if (!bot || !rawPath) continue;
    const path = rawPath.split(/[?#]/)[0] || "/";
    if (isPrivatePath(path)) continue;
    const ts = l.proxy?.timestamp ?? l.timestamp;
    const when = typeof ts === "number" ? new Date(ts) : ts ? new Date(ts) : new Date();
    const date = Number.isNaN(when.getTime())
      ? new Date().toISOString().slice(0, 10)
      : when.toISOString().slice(0, 10);
    const key = `${date}|${bot}|${path}`;
    const cur = out.get(key) ?? { date, bot, path, hits: 0 };
    cur.hits++;
    out.set(key, cur);
  }
  return out;
}

export async function handleVercelLogs(
  db: Db,
  req: Request,
  secret = process.env.VERCEL_LOG_DRAIN_SECRET,
): Promise<Response> {
  const raw = await req.text();
  if (secret && !safeEqual(req.headers.get("x-vercel-signature") ?? "", signVercel(raw, secret)))
    return unauthorized();
  const conn = await connectionForToken(db, req, ["vercel"]);
  if (!conn) return unauthorized();
  const counts = [...countBotHits(parseLogDrain(raw)).values()];
  if (!counts.length) return ignored("No crawler visits in this batch");
  // Atomic add in the database, so concurrent batches never lose counts.
  const rows = counts.map((c) => ({ date: c.date, bot: c.bot, path: c.path, hits: c.hits }));
  const { error } = await db.rpc("add_bot_visits", { _site: conn.siteId, _rows: rows });
  if (error) return json(500, { error: "Could not record the crawler visits." });
  return json(202, { status: "recorded", rows: rows.length });
}
