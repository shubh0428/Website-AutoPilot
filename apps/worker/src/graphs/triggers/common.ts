// Shared helpers for the trigger handlers (spec section 14): events rows, job requests and dates.
import { createHash } from "node:crypto";
import type { Db, JobType } from "@autopilot/core";
import type { JobContext } from "../../runtime/context";

export const DAY_MS = 86_400_000;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Today's date (YYYY-MM-DD) in a time zone, UTC when the zone is unknown. */
export function dateIn(timezone: string, at = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export type EventSource =
  | "github"
  | "vercel"
  | "schedule"
  | "platform_watch"
  | "uptime"
  | "database"
  | "rival"
  | "crm"
  | "cms"
  | "logs";

/** Inserts an events row once per dedupe key. Returns the new row id, or null when it already existed. */
export async function recordEvent(
  db: Db,
  row: {
    siteId: string | null;
    source: EventSource;
    type: string;
    payload: Record<string, unknown>;
    dedupe: string;
  },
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

/** Queues a job through request_job (idempotent per key). Returns the run id. */
export async function requestJob(
  db: Db,
  siteId: string,
  jobType: JobType,
  input: Record<string, unknown>,
  key: string,
): Promise<string> {
  const { data, error } = await db.rpc("request_job", {
    _site: siteId,
    _job_type: jobType,
    _input: input,
    _idempotency_key: key,
  });
  if (error) throw new Error(`could not queue ${jobType}: ${error.message}`);
  return data as string;
}

/** Puts the current job back on its queue after a delay, as a new run (used while waiting for a scan). */
export async function requeueLater(
  ctx: JobContext,
  queue: string,
  input: Record<string, unknown>,
  delaySeconds: number,
) {
  const site = ctx.site!;
  const { data: run, error } = await ctx.db
    .from("agent_runs")
    .insert({ site_id: site.id, agent: "Sentinel", job_type: ctx.msg.job_type, status: "queued", input })
    .select("id")
    .single();
  if (error) throw new Error(`could not requeue: ${error.message}`);
  await ctx.db.rpc("enqueue_job", {
    _queue: queue,
    _message: {
      site_id: site.id,
      job_type: ctx.msg.job_type,
      input,
      idempotency_key: `${ctx.msg.job_type}-${run.id}`,
      requested_by: null,
      run_id: run.id,
    },
    _delay: Math.max(0, Math.round(delaySeconds)),
  });
}

/** The visible text of an HTML page: no scripts, styles or tags, spaces collapsed. */
export function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function titleOf(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const t = m?.[1]?.replace(/\s+/g, " ").trim();
  return t ? t.replace(/&amp;/g, "&") : null;
}
