// T01 and T05 (spec section 14): after the client's own deploy, the re-scan runs; then this check
// compares pages that answered 200 before the deploy with what they answer now. Each page that is gone
// becomes an R003 issue, and Gatekeeper's redirect fixer drafts a 301 to the closest live page.
import { fingerprint, isPrivatePath } from "@autopilot/rules";
import type { JobContext } from "../../runtime/context";
import { politeFetch } from "../../sense/http";
import { recordEvent, requestJob, requeueLater, type EventSource } from "./common";

interface T05Input {
  check?: string;
  scan_run?: string;
  event_id?: string;
  source?: EventSource;
  baseline?: string[];
  attempt?: number;
}

const WAIT_S = Number(process.env.T05_WAIT_S ?? 60);
const MAX_WAITS = 60; // about an hour of waiting for the scan
const MAX_DIRECT_FETCHES = 50;
const GONE = new Set([404, 410]);

export const removedTitle = (status: number) =>
  `This page answered before the latest deploy and is now missing (error ${status}), with no redirect.`;

export async function webhookGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("webhook jobs need a site");
  const input = ctx.msg.input as T05Input;
  if (input.check !== "T05" || !input.scan_run) return { ignored: "unknown webhook check" };

  const { data: run } = await db
    .from("agent_runs")
    .select("status, started_at, created_at")
    .eq("id", input.scan_run)
    .eq("site_id", site.id)
    .maybeSingle();
  if (!run) return { ignored: "scan run not found" };
  if (run.status === "queued" || run.status === "running" || run.status === "waiting") {
    const attempt = (input.attempt ?? 0) + 1;
    if (attempt > MAX_WAITS) {
      await e.status(
        "Sentinel",
        "idle",
        "The re-scan after your deploy took too long, so removed pages were not checked this time",
      );
      return { gave_up: true };
    }
    await requeueLater(ctx, "webhook", { ...input, attempt }, WAIT_S);
    return { waiting_for_scan: input.scan_run, attempt };
  }
  if (run.status !== "succeeded") {
    await e.status(
      "Sentinel",
      "idle",
      "The re-scan after your deploy did not finish, so removed pages were not checked",
    );
    return { skipped: `scan ${run.status}` };
  }

  await e.status("Sentinel", "working", "Checking for pages your deploy removed");
  const scanStart = new Date(run.started_at ?? run.created_at).getTime();
  const baseline = (input.baseline ?? []).filter((u) => !isPrivatePath(u));
  const { data: rows } = await db
    .from("pages")
    .select("id, url, status_code, last_seen_at")
    .eq("site_id", site.id)
    .in("url", baseline.length ? baseline : ["-"]);
  const byUrl = new Map((rows ?? []).map((r) => [String(r.url), r]));

  const removed: { url: string; status: number; pageId: string | null }[] = [];
  let fetched = 0;
  for (const url of baseline) {
    const row = byUrl.get(url);
    const seenNow = row?.last_seen_at && new Date(row.last_seen_at).getTime() >= scanStart - 1000;
    let status: number | null = seenNow ? (row!.status_code as number | null) : null;
    if (status === null && fetched < MAX_DIRECT_FETCHES) {
      // The crawl did not reach it (no link points there any more): ask the page itself.
      fetched++;
      status = await politeFetch(url, { signal, timeoutMs: 10_000 })
        .then((r) => r.status)
        .catch(() => null);
      if (status !== null && row)
        await db
          .from("pages")
          .update({ status_code: status, ...(status >= 400 ? { indexable: false } : {}) })
          .eq("id", row.id);
    }
    if (status !== null && GONE.has(status))
      removed.push({ url, status, pageId: (row?.id as string | undefined) ?? null });
  }

  const fixes: string[] = [];
  for (const r of removed) {
    const path = new URL(r.url).pathname;
    // A dedicated issue whose evidence names only the removed URL, so the redirect fixer touches just that path.
    const title = removedTitle(r.status);
    const { data: ins, error } = await db
      .from("issues")
      .upsert(
        {
          site_id: site.id,
          rule_id: "R003",
          page_id: r.pageId,
          page_url: r.url,
          fingerprint: fingerprint("R003", r.url, title),
          severity: "high",
          title_plain: title,
          evidence: { urls: [r.url], numbers: { status: r.status }, verified: true, trigger: "T05" },
          verified: true,
          status: "open",
          owner_agent: "Gatekeeper",
          last_seen_at: new Date().toISOString(),
        },
        { onConflict: "site_id,fingerprint" },
      )
      .select("id")
      .single();
    if (error) throw new Error(`issue insert failed: ${error.message}`);
    const issueId = ins.id as string;
    await recordEvent(db, {
      siteId: site.id,
      source: input.source ?? "github",
      type: "page_removed",
      payload: { url: r.url, status: r.status, issue_id: issueId, deploy_event: input.event_id ?? null },
      dedupe: `t05:${site.id}:${input.scan_run}:${r.url}`,
    });
    await e.emit("Sentinel", "finding", `Your deploy removed ${path} and nothing redirects it`, {
      foundDelta: 1,
      payload: { issue_id: issueId, url: r.url },
    });
    await e.handoff("Sentinel", "Gatekeeper", `Gatekeeper will redirect ${path} to the closest live page`);
    await requestJob(db, site.id, "fix", { issue_id: issueId, trigger: "T05" }, `t05-fix-${issueId}`);
    fixes.push(issueId);
  }

  await e.status(
    "Sentinel",
    "idle",
    removed.length
      ? `Your deploy removed ${removed.length} page${removed.length === 1 ? "" : "s"}; redirects are being drafted`
      : "Your deploy did not remove any page that was live before",
    { payload: { phase: "done" } },
  );
  return { checked: baseline.length, removed: removed.map((r) => r.url), fix_issues: fixes };
}
