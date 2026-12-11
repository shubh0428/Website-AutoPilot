// publish, watch and rollback (spec section 10 steps 8 to 12, section 22 watch graph).
import type { Site, SiteConnector } from "@autopilot/core";
import { MergeBlockedError, RevertBranchError, type LiveRef } from "@autopilot/connectors";
import type { JobContext } from "../runtime/context";
import type { Emitter } from "../runtime/emitter";
import { ToolLog, withToolLog } from "../runtime/tool-log";
import { Renderer } from "../sense/lens";
import { measurePage } from "../ship/measure";
import { NotConnectedError, platformFor } from "../ship/platform";
import { databaseConnectorFor } from "../ship/db-platform";
import { cmsConnectorFor } from "../ship/cms-platform";
import { edgeConnectorFor } from "../ship/edge-platform";
import { afterDeploy } from "../ship/after-deploy";

interface Resolved {
  connector: SiteConnector;
  productionUrl: string;
  provider: string;
}

/** The connector that owns a fix: GitHub and Vercel for code, the database connector for draft rows. */
async function resolveConnector(ctx: JobContext, fix: { id: string; mode?: string }): Promise<Resolved> {
  if (fix.mode === "edge") {
    return {
      connector: await edgeConnectorFor(ctx.db, ctx.site!.id, ctx.site!.url),
      productionUrl: ctx.site!.url,
      provider: "cloudflare",
    };
  }
  if (fix.mode === "cms") {
    const { connector, type } = await cmsConnectorFor(ctx.db, ctx.site!.id, ctx.site!.url);
    return { connector, productionUrl: ctx.site!.url, provider: type };
  }
  if (fix.mode === "database") {
    const { connector } = await databaseConnectorFor(ctx.db, ctx.storage, ctx.site!.id, () => fix.id);
    const { data: conn } = await ctx.db
      .from("connections")
      .select("meta")
      .eq("site_id", ctx.site!.id)
      .eq("type", "database")
      .single();
    return {
      connector,
      productionUrl: (conn?.meta as { live_origin?: string })?.live_origin ?? ctx.site!.url,
      provider: "database",
    };
  }
  const p = await platformFor(ctx.db, ctx.site!.id);
  return {
    connector: p.connector,
    productionUrl: p.productionUrl,
    provider: p.mock ? "vercel_mock" : "vercel",
  };
}

interface FixRow {
  id: string;
  site_id: string;
  issue_id: string | null;
  agent: string;
  status: string;
  title_plain: string;
  payload: { draftRef?: string; files?: string[]; calendar_id?: string };
  mode: string;
  live_ref: string | null;
  live_at: string | null;
  before_metrics: { botWords?: number | null; lcpMs?: number | null; paths?: string[] };
}

const DAY_S = 86_400;
const WATCH_WINDOW_DAYS = 7;
const MERGE_RETRY_S = 600;

async function loadFix(ctx: JobContext): Promise<FixRow> {
  const fixId = (ctx.msg.input as { fix_id?: string }).fix_id;
  if (!fixId) throw new Error("job needs fix_id");
  const { data } = await ctx.db
    .from("fixes")
    .select("*")
    .eq("id", fixId)
    .eq("site_id", ctx.site!.id)
    .single();
  if (!data) throw new Error("fix not found");
  return data as FixRow;
}

async function enqueue(
  ctx: JobContext,
  jobType: "publish" | "watch",
  input: Record<string, unknown>,
  delaySeconds: number,
) {
  const queue = jobType === "publish" ? "publish" : "watch";
  const { data: run } = await ctx.db
    .from("agent_runs")
    .insert({
      site_id: ctx.site!.id,
      agent: jobType === "publish" ? "Courier" : "Sentinel",
      job_type: jobType,
      status: "queued",
      input,
    })
    .select("id")
    .single();
  await ctx.db.rpc("enqueue_job", {
    _queue: queue,
    _message: {
      site_id: ctx.site!.id,
      job_type: jobType,
      input,
      idempotency_key: `${jobType}-${run!.id}`,
      requested_by: null,
      run_id: run!.id,
    },
    _delay: Math.max(0, Math.round(delaySeconds)),
  });
}

/**
 * Queues one scan to confirm what a change actually settled.
 *
 * Collapsed to one per site per hour: several fixes often go live together, and a scan crawls the
 * whole site, so running one per fix would spend the client's budget measuring the same pages over
 * and over. Delayed a little so the new version is actually being served when it is measured.
 */
async function queueVerificationScan(ctx: JobContext): Promise<void> {
  const hour = new Date().toISOString().slice(0, 13);
  const { data: run } = await ctx.db
    .from("agent_runs")
    .insert({
      site_id: ctx.site!.id,
      agent: "Doctor",
      job_type: "full_scan",
      status: "queued",
      input: { reason: "checking what the change settled" },
      idempotency_key: `verify-${ctx.site!.id}-${hour}`,
    })
    .select("id")
    .maybeSingle();
  // No row means one is already queued for this hour, which is the point.
  if (!run) return;
  await ctx.db.rpc("enqueue_job", {
    _queue: "scan",
    _message: {
      site_id: ctx.site!.id,
      job_type: "full_scan",
      input: { reason: "checking what the change settled" },
      idempotency_key: `verify-${ctx.site!.id}-${hour}`,
      requested_by: null,
      run_id: run.id,
    },
    _delay: VERIFY_SCAN_DELAY_S,
  });
}

/** Long enough for the new version to be the one being served. */
const VERIFY_SCAN_DELAY_S = 180;

export async function publishGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { site, emitter: e } = ctx;
  if (!site || !e) throw new Error("publish needs a site");
  const tools = new ToolLog(e, "Courier");
  return withToolLog(tools, () => publishSteps(ctx, site, e, tools));
}

async function publishSteps(
  ctx: JobContext,
  site: Site,
  e: Emitter,
  tools: ToolLog,
): Promise<Record<string, unknown>> {
  const { db } = ctx;
  const fix = await loadFix(ctx);
  if (fix.status !== "approved") return { skipped: `fix is ${fix.status}` };
  let platform: Resolved;
  try {
    platform = await resolveConnector(ctx, fix);
  } catch (err) {
    if (err instanceof NotConnectedError) {
      await e.status("Courier", "blocked", err.message, { blockedBy: err.connection });
      return { blocked: err.connection };
    }
    throw err;
  }
  await db.from("fixes").update({ status: "publishing" }).eq("id", fix.id);
  await e.status("Courier", "working", `Publishing: ${fix.title_plain}`);
  let live;
  try {
    live = await tools.run(
      {
        connector: "vercel",
        action: "promote to live",
        target: `pull request ${fix.payload.draftRef ?? ""}`.trim(),
        message: `Put the change live: ${fix.title_plain}`,
        failMessage: `Could not put the change live: ${fix.title_plain}`,
        onError: (err) =>
          err instanceof MergeBlockedError
            ? { failMessage: "GitHub is not ready to merge this change yet" }
            : {},
      },
      () => platform.connector.publish(fix.payload.draftRef!),
    );
  } catch (err) {
    if (err instanceof MergeBlockedError) {
      await db.from("fixes").update({ status: "approved" }).eq("id", fix.id);
      await e.status("Courier", "waiting_approval", `Waiting on GitHub: ${err.message}`, {
        payload: { fix_id: fix.id },
      });
      await enqueue(ctx, "publish", { fix_id: fix.id }, MERGE_RETRY_S);
      return { waiting: err.message };
    }
    await db.from("fixes").update({ status: "failed" }).eq("id", fix.id);
    throw err;
  }
  const label =
    fix.mode === "database"
      ? "Published from the database"
      : `PR #${(JSON.parse(live.liveRef) as LiveRef).pr} merged`;
  const now = new Date().toISOString();
  await db.from("fixes").update({ status: "live", live_ref: live.liveRef, live_at: now }).eq("id", fix.id);
  await db.from("deploys").insert({
    site_id: site.id,
    fix_id: fix.id,
    provider: platform.provider,
    deployment_id: live.deployId ?? null,
    url: live.url,
    state: "READY",
  });
  if (fix.issue_id) await db.from("issues").update({ status: "fixed" }).eq("id", fix.issue_id);

  // Measure the site again, because one fix usually settles more than the problem it was raised for.
  //
  // Only the problem a fix was raised against was closed here. A change made once in a shared
  // component fixes the same fault on every page that uses it, and those stayed open: on one client
  // a single structured data fix settled twenty other pages, and the dashboard went on reporting
  // them as outstanding because nothing re-measured. Nothing schedules a full scan, so without this
  // the count would never have caught up.
  await queueVerificationScan(ctx);
  if (fix.payload.calendar_id)
    await db.from("content_calendar").update({ status: "published" }).eq("id", fix.payload.calendar_id);
  await db.from("audit_log").insert({
    org_id: site.orgId,
    site_id: site.id,
    actor: "Courier",
    action: "fix.published",
    target: fix.id,
    reason: fix.title_plain,
    link: label,
  });
  await e.emit("Courier", "published", `Live: ${fix.title_plain}`, {
    state: "idle",
    fixedDelta: 1,
    lastChange: { label },
    payload: { fix_id: fix.id },
  });

  const urls =
    live.url && fix.mode === "database"
      ? [live.url]
      : (fix.before_metrics.paths ?? ["/"]).map((p) => new URL(p, platform.productionUrl).toString());
  await afterDeploy(ctx, urls);

  await e.handoff("Courier", "Sentinel", "Sentinel is watching the change for 7 days");
  await e.status("Sentinel", "working", `Watching: ${fix.title_plain}`, { progress: 0 });
  await enqueue(ctx, "watch", { fix_id: fix.id, check: 1 }, Number(process.env.WATCH_FIRST_DELAY_S ?? 900));
  return { live: true, deployment: live.deployId ?? null, url: live.url ?? null };
}

export interface WatchVerdict {
  worse: boolean;
  reasons: string[];
}

/** Rollback rule: speed, page health or bot readable words got clearly worse than before the change. */
export function watchVerdict(
  before: FixRow["before_metrics"],
  now: { status: number; lcpMs: number | null; botWords: number },
): WatchVerdict {
  const reasons: string[] = [];
  if (now.status >= 400) reasons.push(`the page now answers ${now.status}`);
  if (
    before.lcpMs &&
    now.lcpMs &&
    now.lcpMs > before.lcpMs * 1.2 &&
    now.lcpMs - before.lcpMs > 300 &&
    now.lcpMs > 2500
  ) {
    reasons.push(
      `largest content paint went from ${(before.lcpMs / 1000).toFixed(1)} s to ${(now.lcpMs / 1000).toFixed(1)} s`,
    );
  }
  if (before.botWords && now.botWords < before.botWords * 0.8)
    reasons.push(`bots read ${before.botWords - now.botWords} fewer words`);
  return { worse: reasons.length > 0, reasons };
}

async function rollbackFix(
  ctx: JobContext,
  fix: FixRow,
  reason: string,
  by: "sentinel" | "user",
  metrics: Record<string, unknown>,
) {
  const { db, site, emitter: e } = ctx;
  const platform = await resolveConnector(ctx, fix);
  await e!.status("Sentinel", "working", `Rolling back: ${fix.title_plain}`);
  // The site being safe is the whole point, so a branch that was not tidied is reported and the
  // rollback still counts as done. Treating it as a failure would leave the fix marked live when
  // production no longer serves it, which is the one state nobody could reason about.
  let branchWarning: string | null = null;
  try {
    await platform.connector.rollback(fix.live_ref!);
  } catch (err) {
    if (!(err instanceof RevertBranchError)) throw err;
    branchWarning = err.message;
  }
  const previous =
    fix.mode === "database" ? null : (JSON.parse(fix.live_ref!) as LiveRef).previousDeploymentId;
  const { data: dep } = await db
    .from("deploys")
    .insert({
      site_id: site!.id,
      fix_id: fix.id,
      provider: platform.provider,
      deployment_id: previous,
      url: platform.productionUrl,
      state: "READY",
      is_rollback: true,
    })
    .select("id")
    .single();
  await db
    .from("rollbacks")
    .insert({ site_id: site!.id, deploy_id: dep!.id, fix_id: fix.id, reason, triggered_by: by, metrics });
  await db.from("fixes").update({ status: "rolled_back" }).eq("id", fix.id);
  if (fix.issue_id) await db.from("issues").update({ status: "regressed" }).eq("id", fix.issue_id);
  await db.from("audit_log").insert({
    org_id: site!.orgId,
    site_id: site!.id,
    actor: by === "sentinel" ? "Sentinel" : String(ctx.msg.requested_by ?? "user"),
    action: "fix.rolled_back",
    target: fix.id,
    reason,
  });
  if (branchWarning) await e!.emit("Sentinel", "error", branchWarning);
  await e!.emit("Sentinel", "rolled_back", `Rolled back "${fix.title_plain}": ${reason}`, {
    state: "idle",
    payload: { fix_id: fix.id },
    lastChange: { label: "Rolled back" },
  });
}

export async function watchGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { site, emitter: e } = ctx;
  if (!site || !e) throw new Error("watch needs a site");
  const tools = new ToolLog(e, "Sentinel");
  return withToolLog(tools, () => watchSteps(ctx, site, e, tools));
}

async function watchSteps(
  ctx: JobContext,
  site: Site,
  e: Emitter,
  tools: ToolLog,
): Promise<Record<string, unknown>> {
  const { db, signal } = ctx;
  const input = ctx.msg.input as { fix_id?: string; check?: number };
  const fixes: FixRow[] = [];
  if (input.fix_id) fixes.push(await loadFix(ctx));
  else {
    const since = new Date(Date.now() - WATCH_WINDOW_DAYS * DAY_S * 1000).toISOString();
    const { data } = await db
      .from("fixes")
      .select("*")
      .eq("site_id", site.id)
      .eq("status", "live")
      .gte("live_at", since);
    fixes.push(...((data ?? []) as FixRow[]));
  }
  if (!fixes.length) {
    await e.status("Sentinel", "idle", "No live changes to watch right now", { payload: { phase: "done" } });
    return { checked: [] };
  }
  const renderer = new Renderer();
  const results: Record<string, unknown>[] = [];
  try {
    for (const listed of fixes) {
      // Re-read: an earlier iteration may have rolled this fix back already.
      const { data: fresh } = await db.from("fixes").select("*").eq("id", listed.id).single();
      const fix = fresh as FixRow;
      if (fix.status !== "live" || !fix.live_ref) continue;
      let platform: Resolved;
      try {
        platform = await resolveConnector(ctx, fix);
      } catch (err) {
        if (!(err instanceof NotConnectedError)) throw err;
        await e.status(
          "Sentinel",
          "blocked",
          "Sentinel needs the site's connection back to watch and roll back changes",
          { blockedBy: err.connection },
        );
        results.push({ fix_id: fix.id, blocked: err.connection });
        continue;
      }
      await e.status("Sentinel", "working", `Checking ${fix.title_plain}`);
      const paths = fix.before_metrics.paths ?? ["/"];
      const path = paths[0]!;
      const watched = new URL(path, platform.productionUrl).toString();
      const m = await tools.run(
        {
          connector: "site",
          action: "measure speed",
          target: watched,
          message: `Measured the live page ${watched} after the change`,
          failMessage: `Could not measure the live page ${watched}`,
          sample: "site:watch",
        },
        () => measurePage(renderer, watched, signal),
        (out) => ({ detail: `the page drew in ${out.lcpMs ?? 0} ms and answered ${out.page.status}` }),
      );
      const now = {
        status: m.page.status,
        lcpMs: m.lcpMs,
        botWords: (m.page.bots?.googlebot ?? m.page.raw).wordCount,
      };
      const v = watchVerdict(fix.before_metrics, now);
      await db
        .from("fixes")
        .update({ after_metrics: { ...now, checkedAt: new Date().toISOString() } })
        .eq("id", fix.id);
      // A newer change on the same page is the likelier cause; it is judged (and rolled back) first. That
      // includes one still publishing: production already serves it before its row says live.
      const { data: newer } = await db
        .from("fixes")
        .select("status, live_at, before_metrics")
        .eq("site_id", site.id)
        .neq("id", fix.id)
        .in("status", ["live", "publishing"]);
      const newerOnPage = (newer ?? []).some(
        (n) =>
          (n.status === "publishing" || Date.parse(n.live_at as string) > Date.parse(fix.live_at!)) &&
          ((n.before_metrics as FixRow["before_metrics"]).paths ?? ["/"]).some((p) => paths.includes(p)),
      );
      if (v.worse && !newerOnPage) {
        await rollbackFix(ctx, fix, v.reasons.join("; "), "sentinel", {
          before: fix.before_metrics,
          after: now,
        });
        results.push({ fix_id: fix.id, rolled_back: true, reasons: v.reasons });
        continue;
      }
      const ageDays = (Date.now() - new Date(fix.live_at!).getTime()) / (DAY_S * 1000);
      if (input.fix_id && ageDays < WATCH_WINDOW_DAYS)
        await enqueue(ctx, "watch", { fix_id: fix.id, check: (input.check ?? 1) + 1 }, DAY_S);
      results.push({ fix_id: fix.id, ok: true });
    }
  } finally {
    await renderer.close();
  }
  await e.status(
    "Sentinel",
    "idle",
    results.some((r) => r.rolled_back)
      ? "Rolled back a change that made the site worse"
      : "All watched changes look healthy",
    { payload: { phase: "done" } },
  );
  return { checked: results };
}

export async function rollbackGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const e = ctx.emitter;
  return e ? withToolLog(new ToolLog(e, "Sentinel"), () => rollbackSteps(ctx)) : rollbackSteps(ctx);
}

async function rollbackSteps(ctx: JobContext): Promise<Record<string, unknown>> {
  // Kill switch: turn the edge layer off so the original site is back instantly (spec section 17).
  if ((ctx.msg.input as { edge_disable?: boolean }).edge_disable) {
    const edge = await edgeConnectorFor(ctx.db, ctx.site!.id, ctx.site!.url);
    await edge.disable();
    await ctx.db.from("audit_log").insert({
      org_id: ctx.site!.orgId,
      site_id: ctx.site!.id,
      actor: "Sentinel",
      action: "edge.disabled",
      target: ctx.site!.domain,
      reason: "Kill switch",
    });
    await ctx.emitter?.emit(
      "Sentinel",
      "rolled_back",
      "Edge layer turned off: visitors see the original site",
      { state: "idle" },
    );
    return { edge_disabled: true };
  }
  const fix = await loadFix(ctx);
  if (fix.status !== "live") return { skipped: `fix is ${fix.status}` };
  const reason = (ctx.msg.input as { reason?: string }).reason ?? "Rolled back from the dashboard";
  // Uptime (T13) and other automatic checks queue rollbacks without a user; only dashboard requests count as the user's.
  const by = ctx.msg.requested_by && ctx.msg.requested_by !== "schedule" ? "user" : "sentinel";
  await rollbackFix(ctx, fix, reason, by, {});
  return { rolled_back: true };
}
