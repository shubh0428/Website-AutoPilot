// Queue consumer: reads pgmq, runs the graph for each job, records the outcome.
import { jobMessageSchema, WRITE_JOBS, type Db, type JobType, type QueueName } from "@autopilot/core";
import { db } from "../supabase";
import { env } from "../env";
import type { JobContext } from "./context";
import { siteFromRow } from "./context";
import { Emitter } from "./emitter";
import { CostMeter, createLLMs } from "./llm";
import { handlerFor, URGENT_JOBS } from "./router";
import { AbortError, RetryableError } from "./sleep";
import { createStorage } from "./storage";
import { log } from "./log";

export interface QueueRecord {
  msg_id: number;
  read_ct: number;
  enqueued_at: string;
  message: unknown;
}

const MAX_ATTEMPTS = 3;
const VISIBILITY_SECONDS = 600;
const KILL_POLL_MS = 2000;

export async function readOne(queue: QueueName): Promise<QueueRecord | null> {
  const { data, error } = await db().rpc("read_jobs", { _queue: queue, _vt: VISIBILITY_SECONDS, _qty: 1 });
  if (error) throw new Error(`read_jobs(${queue}) failed: ${error.message}`);
  return (data as QueueRecord[] | null)?.[0] ?? null;
}

async function spentToday(siteId: string): Promise<number> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { data } = await db()
    .from("agent_runs")
    .select("cost_usd")
    .eq("site_id", siteId)
    .gte("created_at", since.toISOString());
  return (data ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
}

/** The design jobs that call a model. The rest of the design work costs nothing to run. */
const DESIGN_DRAFTING_JOBS: ReadonlySet<JobType> = new Set<JobType>(["design_brand", "design_compose"]);

/**
 * Jobs that never call a model.
 *
 * The daily budget exists to cap what a site spends on models, so a job that cannot spend anything has
 * no business being stopped by it. Opening a pull request, auditing a page or testing a pattern were
 * all being cancelled once the day's drafting had used the budget up, which left a client's own choice
 * silently doing nothing.
 */
const NO_MODEL_JOBS: ReadonlySet<JobType> = new Set<JobType>([
  "design_build",
  "design_audit",
  "design_curate",
]);

/**
 * What the design work alone has cost this site today. Design calls are far larger than the rest of
 * the work, so they get their own ceiling on top of the site's daily budget: a runaway set of
 * regenerations can then never eat the budget that keeps the site's SEO work running.
 */
async function designSpentToday(siteId: string): Promise<number> {
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const { data } = await db()
    .from("agent_runs")
    .select("cost_usd")
    .eq("site_id", siteId)
    .like("job_type", "design_%")
    .gte("created_at", since.toISOString());
  return (data ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
}

export async function processRecord(
  queue: QueueName,
  rec: QueueRecord,
): Promise<"done" | "retry" | "dropped"> {
  const client = db();
  const parsed = jobMessageSchema.safeParse(rec.message);
  if (!parsed.success) {
    log.warn("invalid job message, archiving", { queue, msgId: rec.msg_id });
    await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
    return "dropped";
  }
  const msg = parsed.data;
  // A job queued through the app carries the run it belongs to. A job queued straight onto the queue,
  // by a script or an operator, does not, and every cost on it used to go unrecorded: the row was never
  // written, so the money was spent and nothing showed it, and the daily budget gate under counted.
  // The worker now opens its own run row in that case, so no job runs untracked.
  let runId = msg.run_id ?? null;
  const handler = handlerFor(msg.job_type);

  const setRun = async (patch: Record<string, unknown>) => {
    if (runId) await client.from("agent_runs").update(patch).eq("id", runId);
  };

  if (!handler) {
    await setRun({
      status: "failed",
      error_plain: `No handler for ${msg.job_type} yet`,
      finished_at: new Date().toISOString(),
    });
    await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
    return "dropped";
  }

  let site = null;
  /** This site's own daily design ceiling, when it has set one. */
  let siteDesignCap: number | null = null;
  let emitter: Emitter | null = null;
  if (msg.site_id) {
    const { data: siteRow } = await client.from("sites").select("*").eq("id", msg.site_id).maybeSingle();
    if (!siteRow) {
      await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
      return "dropped";
    }
    site = siteFromRow(siteRow);
    if (!runId) {
      // A retry of the same message must land on the same run, not open a second one, so the key the
      // job was queued with is looked up first. That is the same rule the app's own queueing uses.
      const { data: existing } = await client
        .from("agent_runs")
        .select("id")
        .eq("site_id", site.id)
        .eq("idempotency_key", msg.idempotency_key)
        .maybeSingle();
      if (existing) runId = existing.id as string;
      else {
        const { data: opened, error } = await client
          .from("agent_runs")
          .insert({
            site_id: site.id,
            agent: "Conductor",
            job_type: msg.job_type,
            idempotency_key: msg.idempotency_key,
            status: "queued",
            input: msg.input ?? {},
          })
          .select("id")
          .single();
        if (error) log.warn("could not open a run row", { jobType: msg.job_type, error: error.message });
        runId = opened?.id ?? null;
      }
    }
    emitter = new Emitter(client, site.id, runId);
    // Safety work (rollbacks, turning the edge layer off) is exactly what the kill switch asks for.
    const safety = msg.input.safety === true && msg.job_type === "rollback";
    if (site.killSwitch && !safety) {
      await setRun({
        status: "cancelled",
        error_plain: "Stopped by the kill switch",
        finished_at: new Date().toISOString(),
      });
      await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
      return "dropped";
    }
    const budget = Number(siteRow.daily_budget_usd ?? env.dailyBudgetDefault);
    const gated = !URGENT_JOBS.has(msg.job_type) && !NO_MODEL_JOBS.has(msg.job_type);
    if (gated && (await spentToday(site.id)) >= budget) {
      await emitter.status(
        "Conductor",
        "blocked",
        "Daily budget reached, non urgent work waits until tomorrow",
        {
          blockedBy: "budget",
        },
      );
      await setRun({
        status: "cancelled",
        error_plain: "Daily budget reached",
        finished_at: new Date().toISOString(),
      });
      await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
      return "dropped";
    }
    // The site's own limit wins, so it can be changed without a redeploy. The environment value is
    // only the default for a site that has never had one set.
    siteDesignCap =
      siteRow.design_daily_cap_usd === null || siteRow.design_daily_cap_usd === undefined
        ? null
        : Number(siteRow.design_daily_cap_usd);
    const designCap = siteDesignCap ?? env.designDailyCap;
    // The cap exists to limit what the design work spends on models, so it only stops the jobs that
    // actually draft with one. Opening a pull request, auditing a page or testing a pattern costs
    // nothing, and blocking those would strand work that has already been paid for.
    if (DESIGN_DRAFTING_JOBS.has(msg.job_type) && (await designSpentToday(site.id)) >= designCap) {
      await emitter.status(
        "Composer",
        "blocked",
        "Today's design budget is used up. Design work carries on tomorrow.",
        { blockedBy: "budget" },
      );
      await setRun({
        status: "cancelled",
        error_plain: "Daily design budget reached",
        finished_at: new Date().toISOString(),
      });
      await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
      return "dropped";
    }
  }

  const holder = `${runId ?? rec.msg_id}`;
  const needsLock = WRITE_JOBS.has(msg.job_type) && msg.site_id;
  if (needsLock) {
    const { data: got } = await client.rpc("acquire_site_lock", {
      _site: msg.site_id,
      _holder: holder,
      _ttl_seconds: 900,
    });
    if (!got) {
      await client.rpc("retry_job_later", { _queue: queue, _msg_id: rec.msg_id, _delay_seconds: 30 });
      return "retry";
    }
  }

  const controller = new AbortController();
  const killTimer = msg.site_id
    ? setInterval(async () => {
        const { data } = await client
          .from("sites")
          .select("kill_switch")
          .eq("id", msg.site_id!)
          .maybeSingle();
        if (data?.kill_switch) controller.abort();
      }, KILL_POLL_MS)
    : null;

  const meter = new CostMeter();
  // What this one job may spend. A design job gets what is left of today's design cap, so a long page
  // stops part way through rather than spending the whole day's allowance on a single option.
  const maxUsd = !site
    ? 1
    : msg.job_type.startsWith("design_")
      ? Math.max(0, (siteDesignCap ?? env.designDailyCap) - (await designSpentToday(site.id)))
      : Number(env.dailyBudgetDefault);
  const ctx: JobContext = {
    db: client,
    msg,
    runId,
    site,
    emitter,
    llm: createLLMs(meter),
    meter,
    storage: createStorage(client),
    signal: controller.signal,
    budget: { maxUsd, spentUsd: () => meter.spent },
  };

  await setRun({ status: "running", attempt: rec.read_ct, started_at: new Date().toISOString() });
  try {
    const output = await handler(ctx);
    await setRun({
      status: "succeeded",
      output,
      finished_at: new Date().toISOString(),
      tokens_in: meter.tokensIn,
      tokens_out: meter.tokensOut,
      cost_usd: meter.spent,
    });
    await client.rpc("ack_job", { _queue: queue, _msg_id: rec.msg_id });
    if (emitter && site) await settleConductor(client, site.id, runId, emitter);
    return "done";
  } catch (err) {
    const e = err as Error;
    if (e instanceof AbortError || controller.signal.aborted) {
      await setRun({
        status: "cancelled",
        error_plain: "Stopped by the kill switch",
        finished_at: new Date().toISOString(),
      });
      await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
      return "dropped";
    }
    if (e instanceof RetryableError && rec.read_ct < MAX_ATTEMPTS) {
      const delay = 10 * 2 ** (rec.read_ct - 1);
      await setRun({ status: "queued", error_plain: `Network problem, retrying in ${delay} seconds` });
      await client.rpc("retry_job_later", { _queue: queue, _msg_id: rec.msg_id, _delay_seconds: delay });
      return "retry";
    }
    log.error("job failed", { queue, jobType: msg.job_type, runId, error: e.message });
    await setRun({
      status: "failed",
      error_plain: e.message.slice(0, 500),
      finished_at: new Date().toISOString(),
      tokens_in: meter.tokensIn,
      tokens_out: meter.tokensOut,
      cost_usd: meter.spent,
    });
    if (emitter) {
      await emitter
        .status(
          "Conductor",
          "error",
          `The ${msg.job_type.replace(/_/g, " ")} job failed. Details are in the run log.`,
        )
        .catch(() => undefined);
    }
    await client.rpc("archive_job", { _queue: queue, _msg_id: rec.msg_id });
    return "dropped";
  } finally {
    if (killTimer) clearInterval(killTimer);
    if (needsLock) await client.rpc("release_site_lock", { _site: msg.site_id, _holder: holder });
    // Whatever happened, no card may be left saying "working" for a run that has stopped.
    await releaseAgents(client, msg.site_id, runId).catch(() => undefined);
  }
}

/**
 * request_job puts Conductor in "queued". Jobs run by other agents (Ledger, Radar, Herald...) never touch
 * Conductor, so once nothing else is waiting for this site its card goes back to idle.
 */
async function settleConductor(
  db: Db,
  siteId: string,
  runId: string | null,
  emitter: Emitter,
): Promise<void> {
  let others = db
    .from("agent_runs")
    .select("id", { count: "exact", head: true })
    .eq("site_id", siteId)
    .in("status", ["queued", "running"]);
  if (runId) others = others.neq("id", runId);
  const [{ data: card }, { count }] = await Promise.all([
    db.from("agent_status").select("state").eq("site_id", siteId).eq("agent", "Conductor").maybeSingle(),
    others,
  ]);
  if (card?.state !== "queued" || (count ?? 0) > 0) return;
  await emitter.status("Conductor", "idle", "All queued work is finished").catch(() => undefined);
}

/**
 * Puts every card this run was holding back to idle. Without this a crashed job leaves agents saying
 * "working" forever and the pipeline strip counting work that stopped. Blocked and error cards are left
 * alone: they carry a reason the owner still needs to read.
 */
const ACTIVE_STATES = ["queued", "thinking", "working", "waiting_approval"];

async function releaseAgents(db: Db, siteId: string | null, runId: string | null): Promise<void> {
  if (!runId || !siteId) return;
  const { data: held } = await db
    .from("agent_status")
    .select("agent")
    .eq("site_id", siteId)
    .eq("run_id", runId)
    .in("state", ACTIVE_STATES);
  if (!held?.length) return;
  await db
    .from("agent_status")
    .update({
      state: "idle",
      current_task_plain: "Stopped when the job ended",
      progress: null,
      last_event_at: new Date().toISOString(),
    })
    .eq("site_id", siteId)
    .eq("run_id", runId)
    .in("state", ACTIVE_STATES);
}
