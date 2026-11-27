// T13 uptime and certificate (every 5 minutes) and T08 speed regression (a daily lab run of the same job
// with input {lab:true}), spec section 14. Sentinel alerts after 2 failed checks in a row or when the
// certificate has under 14 days left, and rolls back the last change when it went live just before the outage.
import { connect } from "node:tls";
import { isIP } from "node:net";
import { fingerprint } from "@autopilot/rules";
import type { JobContext } from "../../runtime/context";
import { politeFetch } from "../../sense/http";
import { Renderer } from "../../sense/lens";
import { measurePage } from "../../ship/measure";
import { dateIn, isoDay, recordEvent, requestJob } from "./common";

const TIMEOUT_MS = 10_000;
const CERT_WARN_DAYS = 14;
const ROLLBACK_WINDOW_MS = 2 * 3600_000;
const LAB_HOUR_UTC = 6;
const LCP_TARGET_MS = 2500;

export interface Probe {
  status: number | null;
  ms: number;
  ok: boolean;
  error: string | null;
}

/** HEAD first (cheap); a failed or refused HEAD is confirmed with a GET. */
export async function probe(url: string, signal: AbortSignal): Promise<Probe> {
  const started = Date.now();
  let error: string | null = null;
  for (const method of ["HEAD", "GET"] as const) {
    try {
      const r = await politeFetch(url, { method, signal, timeoutMs: TIMEOUT_MS, maxBytes: 64 * 1024 });
      if (r.status < 400 || method === "GET")
        return {
          status: r.status,
          ms: Date.now() - started,
          ok: r.status < 400,
          error: r.status < 400 ? null : `answered ${r.status}`,
        };
    } catch (e) {
      if (signal.aborted) throw e;
      error = (e as Error).message;
    }
  }
  return { status: null, ms: Date.now() - started, ok: false, error };
}

/** Days until the site's TLS certificate expires, or null when it cannot be read. */
export function certDaysLeft(host: string, port = 443): Promise<number | null> {
  const { promise, resolve } = Promise.withResolvers<number | null>();
  const socket = connect({
    host,
    port,
    ...(isIP(host) ? {} : { servername: host }),
    rejectUnauthorized: false,
    timeout: TIMEOUT_MS,
  });
  const done = (v: number | null) => {
    socket.destroy();
    resolve(v);
  };
  socket.once("secureConnect", () => {
    const validTo = socket.getPeerCertificate()?.valid_to;
    const t = validTo ? Date.parse(validTo) : NaN;
    done(Number.isFinite(t) ? Math.floor((t - Date.now()) / 86_400_000) : null);
  });
  socket.once("error", () => done(null));
  socket.once("timeout", () => done(null));
  return promise;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** T08: lab LCP of the home page against the median of the last 7 daily scores. */
async function labRun(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  await e!.status("Sentinel", "working", "Running the daily speed test on your home page");
  const renderer = new Renderer();
  let lcpMs: number | null;
  try {
    lcpMs = (await measurePage(renderer, site!.url, signal)).lcpMs;
  } finally {
    await renderer.close();
  }
  if (lcpMs === null) {
    await e!.status("Sentinel", "idle", "The daily speed test could not measure the home page this time");
    return { lab: true, lcpMs: null };
  }
  const today = dateIn(site!.timezone);
  const { data: past } = await db
    .from("scores_daily")
    .select("lcp_ms")
    .eq("site_id", site!.id)
    .lt("date", today)
    .not("lcp_ms", "is", null)
    .order("date", { ascending: false })
    .limit(7);
  const history = (past ?? []).map((r) => Number(r.lcp_ms));
  const med = history.length ? median(history) : null;
  const { error } = await db
    .from("scores_daily")
    .upsert({ site_id: site!.id, date: today, lcp_ms: lcpMs }, { onConflict: "site_id,date" });
  if (error) throw new Error(`scores_daily upsert failed: ${error.message}`);

  const regressed = med !== null && lcpMs > med * 1.2 && lcpMs > LCP_TARGET_MS;
  if (!regressed) {
    await e!.status(
      "Sentinel",
      "idle",
      `Home page paints its main content in ${(lcpMs / 1000).toFixed(1)} s (lab, ESTIMATED)`,
      { payload: { lcpMs, medianLcpMs: med } },
    );
    return { lab: true, lcpMs, medianLcpMs: med, regressed: false };
  }
  const s = (ms: number) => (ms / 1000).toFixed(1);
  const title = `The home page got slower: the main content takes about ${s(lcpMs)} seconds to appear, up from ${s(med!)} seconds (target under 2.5 seconds)`;
  const { data: issue, error: issueErr } = await db
    .from("issues")
    .upsert(
      {
        site_id: site!.id,
        rule_id: "R030",
        page_url: site!.url,
        fingerprint: fingerprint("R030", site!.url, `t08 speed regression ${today}`),
        severity: lcpMs > 4000 ? "high" : "medium",
        title_plain: title,
        evidence: {
          urls: [site!.url],
          numbers: { lcpMs, medianLcpMs: med! },
          verified: false,
          trigger: "T08",
        },
        verified: false,
        status: "open",
        owner_agent: "Sprinter",
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "site_id,fingerprint" },
    )
    .select("id")
    .single();
  if (issueErr) throw new Error(`issue insert failed: ${issueErr.message}`);
  await recordEvent(db, {
    siteId: site!.id,
    source: "uptime",
    type: "speed_regression",
    payload: { lcpMs, medianLcpMs: med, issue_id: issue.id },
    dedupe: `t08:${site!.id}:${today}`,
  });
  await e!.emit(
    "Sentinel",
    "finding",
    `Home page got slower: ${s(lcpMs)} s, up from ${s(med!)} s (lab, ESTIMATED)`,
    { foundDelta: 1, payload: { issue_id: issue.id } },
  );
  await e!.handoff("Sentinel", "Sprinter", "Sprinter will look for the heavy asset or script");
  await e!.status("Sprinter", "queued", "Find what made the home page slower", {
    payload: { issue_id: issue.id },
  });
  return { lab: true, lcpMs, medianLcpMs: med, regressed: true, issue_id: issue.id };
}

export async function uptimeGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("uptime needs a site");
  if ((ctx.msg.input as { lab?: boolean }).lab) return labRun(ctx);

  const url = new URL(site.url);
  const p = await probe(site.url, signal);
  const certDays =
    url.protocol === "https:" ? await certDaysLeft(url.hostname, Number(url.port || 443)) : null;
  const { data: prevRows } = await db
    .from("uptime_checks")
    .select("id, ok, created_at")
    .eq("site_id", site.id)
    .order("created_at", { ascending: false })
    .limit(1);
  const prev = prevRows?.[0] ?? null;
  const { data: check, error } = await db
    .from("uptime_checks")
    .insert({
      site_id: site.id,
      status: p.status,
      ms: p.ms,
      ok: p.ok,
      cert_days_left: certDays,
      error: p.error,
    })
    .select("id, created_at")
    .single();
  if (error) throw new Error(`uptime_checks insert failed: ${error.message}`);
  const out: Record<string, unknown> = { ok: p.ok, status: p.status, ms: p.ms, cert_days_left: certDays };

  if (!p.ok && prev && !prev.ok) {
    // Confirmed outage: find when it started (the first failed check after the last good one).
    const { data: lastOk } = await db
      .from("uptime_checks")
      .select("created_at")
      .eq("site_id", site.id)
      .eq("ok", true)
      .order("created_at", { ascending: false })
      .limit(1);
    let q = db
      .from("uptime_checks")
      .select("id, created_at")
      .eq("site_id", site.id)
      .eq("ok", false)
      .order("created_at", { ascending: true })
      .limit(1);
    if (lastOk?.[0]) q = q.gt("created_at", lastOk[0].created_at);
    const { data: first } = await q;
    const start = first?.[0] ?? check;
    const startedAt = new Date(start.created_at).getTime();
    const alert = await recordEvent(db, {
      siteId: site.id,
      source: "uptime",
      type: "site_down",
      payload: { status: p.status, error: p.error, since: start.created_at },
      dedupe: `t13-down:${site.id}:${start.id}`,
    });
    out.down = true;
    if (alert) {
      await e.emit(
        "Sentinel",
        "error",
        `Your site is down: ${p.status ? `it answers ${p.status}` : "it does not answer"} (2 checks in a row)`,
        { state: "error", payload: { status: p.status, since: start.created_at } },
      );
      const { data: deploys } = await db
        .from("deploys")
        .select("id, fix_id, created_at, is_rollback")
        .eq("site_id", site.id)
        .order("created_at", { ascending: false })
        .limit(1);
      const last = deploys?.[0];
      const liveAt = last ? new Date(last.created_at).getTime() : 0;
      if (
        last &&
        !last.is_rollback &&
        last.fix_id &&
        liveAt <= startedAt &&
        startedAt - liveAt <= ROLLBACK_WINDOW_MS
      ) {
        const { data: fix } = await db
          .from("fixes")
          .select("status, title_plain")
          .eq("id", last.fix_id)
          .maybeSingle();
        if (fix?.status === "live") {
          out.rollback_run = await requestJob(
            db,
            site.id,
            "rollback",
            { fix_id: last.fix_id, reason: "Site went down after this change" },
            `t13-rollback-${last.id}`,
          );
          await e.handoff(
            "Sentinel",
            "Courier",
            `Rolling back "${fix.title_plain}": the site went down after this change`,
          );
        }
      }
    }
  } else if (p.ok && prev && !prev.ok) {
    const { count } = await db
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("site_id", site.id)
      .eq("type", "site_down")
      .gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
    if (count)
      await e.status("Sentinel", "idle", `Your site is back up (answered in ${p.ms} ms)`, {
        payload: { status: p.status },
      });
  }

  if (certDays !== null && certDays < CERT_WARN_DAYS) {
    const today = isoDay(new Date());
    const fresh = await recordEvent(db, {
      siteId: site.id,
      source: "uptime",
      type: "cert_expiring",
      payload: { days_left: certDays },
      dedupe: `t13-cert:${site.id}:${today}`,
    });
    if (fresh)
      await e.emit(
        "Sentinel",
        "error",
        `Your security certificate expires in ${certDays} day${certDays === 1 ? "" : "s"}. Renew it with your host.`,
        { state: "error", payload: { days_left: certDays } },
      );
  }

  // T08: one lab speed test a day, on the first check after 06:00 UTC.
  if (new Date().getUTCHours() >= LAB_HOUR_UTC) {
    const today = isoDay(new Date());
    const fresh = await recordEvent(db, {
      siteId: site.id,
      source: "uptime",
      type: "lab_run_queued",
      payload: { date: today },
      dedupe: `t08-lab:${site.id}:${today}`,
    });
    if (fresh) out.lab_run = await requestJob(db, site.id, "uptime", { lab: true }, `uptime-lab-${today}`);
  }
  return out;
}
