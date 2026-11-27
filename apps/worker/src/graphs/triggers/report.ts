// T14 weekly report (spec sections 14 and 16): Conductor composes the week (the 7 scores now, a week ago
// and at the baseline, problems found, fixes live, rollbacks, approvals waiting, the next 3 actions),
// stores it in `reports` and drafts one email per owner, admin or approver. Recipients are stored only as
// a hash and a masked label; the deliver job resolves the address at send time.
import { comparePriority, SEVERITY_IMPACT, type Severity } from "@autopilot/core";
import { hashContact, maskEmail } from "@autopilot/connectors";
import { RULE_META_BY_ID } from "@autopilot/rules";
import type { JobContext } from "../../runtime/context";
import { DAY_MS, dateIn } from "./common";

export const SCORE_KEYS = [
  "bot_readability",
  "site_health",
  "ai_sov",
  "citation_share",
  "fact_conflicts",
  "lcp_ms",
  "avg_position",
] as const;
type ScoreKey = (typeof SCORE_KEYS)[number];
type ScoreRow = { date: string; is_baseline: boolean } & Record<ScoreKey, number | string | null>;

const LABELS: Record<ScoreKey, string> = {
  bot_readability: "Bot readability",
  site_health: "Site health",
  ai_sov: "AI share of voice",
  citation_share: "AI citation share",
  fact_conflicts: "Fact conflicts",
  lcp_ms: "Home page paint time (ms)",
  avg_position: "Average Google position",
};

export interface ScoreLine {
  now: number | null;
  week_ago: number | null;
  baseline: number | null;
}

/** Per score: the latest value on or before a date (rows sorted newest first). */
function valueAt(rows: ScoreRow[], key: ScoreKey, onOrBefore: string): number | null {
  const r = rows.find((x) => x.date <= onOrBefore && x[key] !== null);
  return r ? Number(r[key]) : null;
}

export function scoreLines(rows: ScoreRow[], today: string, weekAgo: string): Record<ScoreKey, ScoreLine> {
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? 1 : -1));
  const base = sorted.find((r) => r.is_baseline) ?? sorted[sorted.length - 1];
  const out = {} as Record<ScoreKey, ScoreLine>;
  for (const k of SCORE_KEYS) {
    out[k] = {
      now: valueAt(sorted, k, today),
      week_ago: valueAt(sorted, k, weekAgo),
      baseline: base && base[k] !== null ? Number(base[k]) : null,
    };
  }
  return out;
}

export async function reportGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("report needs a site");
  await e.status("Conductor", "working", "Writing your weekly report");
  const now = new Date();
  const since = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const today = dateIn(site.timezone, now);
  const weekAgo = dateIn(site.timezone, new Date(now.getTime() - 7 * DAY_MS));
  const periodStart = dateIn(site.timezone, new Date(now.getTime() - 6 * DAY_MS));

  const count = async (q: PromiseLike<{ count: number | null }>) => (await q).count ?? 0;
  const [scoresRes, baseRes, issuesFound, fixesLive, rollbacks, approvalsWaiting, openRes] =
    await Promise.all([
      db
        .from("scores_daily")
        .select(`date, is_baseline, ${SCORE_KEYS.join(", ")}`)
        .eq("site_id", site.id)
        .gte("date", dateIn(site.timezone, new Date(now.getTime() - 60 * DAY_MS)))
        .order("date", { ascending: false }),
      db
        .from("scores_daily")
        .select(`date, is_baseline, ${SCORE_KEYS.join(", ")}`)
        .eq("site_id", site.id)
        .eq("is_baseline", true)
        .limit(1),
      count(
        db
          .from("issues")
          .select("id", { count: "exact", head: true })
          .eq("site_id", site.id)
          .gte("first_seen_at", since),
      ),
      count(
        db
          .from("fixes")
          .select("id", { count: "exact", head: true })
          .eq("site_id", site.id)
          .gte("live_at", since),
      ),
      count(
        db
          .from("rollbacks")
          .select("id", { count: "exact", head: true })
          .eq("site_id", site.id)
          .gte("created_at", since),
      ),
      count(
        db
          .from("approvals")
          .select("id", { count: "exact", head: true })
          .eq("site_id", site.id)
          .eq("status", "pending"),
      ),
      db
        .from("issues")
        .select("id, rule_id, title_plain, severity, verified")
        .eq("site_id", site.id)
        .in("status", ["open", "regressed"])
        .limit(1000),
    ]);
  const rows = [
    ...((scoresRes.data ?? []) as unknown as ScoreRow[]),
    ...((baseRes.data ?? []) as unknown as ScoreRow[]),
  ];
  const scores = scoreLines(rows, today, weekAgo);
  const nextActions = (openRes.data ?? [])
    .map((i) => ({
      i,
      p: {
        impact: SEVERITY_IMPACT[i.severity as Severity],
        confidence: i.verified ? 1 : 0.6,
        effort: 2,
        tier: RULE_META_BY_ID[i.rule_id]?.defaultTier ?? "amber",
      },
    }))
    .sort((a, b) => comparePriority(a.p, b.p))
    .slice(0, 3)
    .map(({ i }) => ({
      issue_id: i.id as string,
      rule_id: i.rule_id as string,
      title: i.title_plain as string,
    }));

  const health = scores.site_health;
  const healthLine =
    health.now === null
      ? "Site health has no score yet."
      : `Site health is ${Math.round(health.now)}${health.week_ago !== null ? ` (${health.now >= health.week_ago ? "up" : "down"} ${Math.abs(Math.round(health.now - health.week_ago))} from last week)` : ""}.`;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const summary = `This week: ${plural(issuesFound, "problem", "problems")} found, ${plural(fixesLive, "fix", "fixes")} went live, ${plural(rollbacks, "rollback", "rollbacks")}, ${plural(approvalsWaiting, "approval waits", "approvals wait")} for you. ${healthLine}`;
  const body = {
    period: { start: periodStart, end: today },
    scores,
    issues_found: issuesFound,
    fixes_live: fixesLive,
    rollbacks,
    approvals_waiting: approvalsWaiting,
    next_actions: nextActions,
  };
  const { data: report, error } = await db
    .from("reports")
    .insert({ site_id: site.id, period_start: periodStart, period_end: today, summary_plain: summary, body })
    .select("id")
    .single();
  if (error) throw new Error(`reports insert failed: ${error.message}`);

  const fmt = (v: number | null) => (v === null ? "no data" : String(Math.round(v * 10) / 10));
  const text = [
    `Weekly report for ${site.name}, ${periodStart} to ${today}`,
    "",
    summary,
    "",
    "Scores (now, a week ago, at the start):",
    ...SCORE_KEYS.map(
      (k) => `${LABELS[k]}: ${fmt(scores[k].now)}, ${fmt(scores[k].week_ago)}, ${fmt(scores[k].baseline)}`,
    ),
    "",
    nextActions.length ? "Next up:" : "Nothing is waiting in the problem list.",
    ...nextActions.map((a, i) => `${i + 1}. ${a.title}`),
  ].join("\n");

  const { data: members } = await db
    .from("org_members")
    .select("user_id")
    .eq("org_id", site.orgId)
    .in("role", ["owner", "admin", "approver"]);
  const drafted: string[] = [];
  for (const m of members ?? []) {
    const { data } = await db.auth.admin.getUserById(m.user_id);
    const email = data.user?.email;
    if (!email) continue;
    const { data: msg, error: msgErr } = await db
      .from("messages")
      .insert({
        site_id: site.id,
        channel: "email",
        purpose: "report",
        to_hash: hashContact(email),
        to_label: maskEmail(email),
        subject: `Your weekly report for ${site.name}`,
        body: text,
        status: "draft",
      })
      .select("id")
      .single();
    if (msgErr) throw new Error(`messages insert failed: ${msgErr.message}`);
    await db.rpc("request_job", {
      _site: site.id,
      _job_type: "deliver",
      _input: { message_id: msg.id },
      _idempotency_key: `deliver-${msg.id}`,
    });
    drafted.push(msg.id as string);
  }

  await e.emit("Conductor", "status", `Weekly report ready: ${summary}`, {
    state: "idle",
    payload: { report_id: report.id, messages: drafted.length },
    lastChange: { label: "Weekly report written" },
  });
  return { report_id: report.id, messages: drafted, ...body };
}
