// C13 update impact analysis and the learning store (spec sections 14 and 23), global weekly job carried by
// one site. Fix outcomes (live or rolled back, with 28 day click deltas on the changed pages) and finished
// experiments from ALL sites become anonymous playbook rows per niche, kind and variant: no site ids.
import type { Db } from "@autopilot/core";
import {
  aggregatePlaybook,
  clickDelta,
  fixSucceeded,
  IMPACT_WINDOW_DAYS,
  type Outcome,
} from "@autopilot/agents/grow/index";
import type { JobContext } from "../../runtime/context";
import { pathForFile } from "../fix";
import { allRows as all } from "./rows";

const DAY = 86_400_000;

interface FixRow {
  site_id: string;
  agent: string;
  status: "live" | "rolled_back";
  payload: { files?: string[]; url?: string } | null;
  live_at: string | null;
}

interface ExperimentRow {
  site_id: string;
  kind: "title" | "format" | "fix_outcome";
  variant: Record<string, unknown> | null;
  result: Record<string, unknown> | null;
}

const fixPages = (f: FixRow) => [
  ...(f.payload?.files ?? []).map(pathForFile),
  ...(f.payload?.url ? [f.payload.url] : []),
];

/** Outcomes across every client, ready for aggregatePlaybook. */
export async function collectOutcomes(db: Db, now: Date = new Date()): Promise<Outcome[]> {
  const sites = await all<{ id: string; niche: string | null }>((a, b) =>
    db.from("sites").select("id, niche").order("id").range(a, b),
  );
  const niche = new Map(sites.map((s) => [s.id, s.niche?.trim().toLowerCase() || "general"]));
  const outcomes: Outcome[] = [];

  const fixes = await all<FixRow>((a, b) =>
    db
      .from("fixes")
      .select("site_id, agent, status, payload, live_at")
      .in("status", ["live", "rolled_back"])
      .order("id")
      .range(a, b),
  );
  for (const f of fixes) {
    let delta = null;
    const liveAt = f.live_at ? new Date(f.live_at) : null;
    if (liveAt && now.getTime() - liveAt.getTime() >= IMPACT_WINDOW_DAYS * DAY) {
      const from = new Date(liveAt.getTime() - IMPACT_WINDOW_DAYS * DAY).toISOString().slice(0, 10);
      const to = new Date(liveAt.getTime() + IMPACT_WINDOW_DAYS * DAY).toISOString().slice(0, 10);
      const rows = await all<{ date: string; page: string; clicks: number }>((a, b) =>
        db
          .from("gsc_daily")
          .select("date, page, clicks")
          .eq("site_id", f.site_id)
          .gte("date", from)
          .lte("date", to)
          .order("id")
          .range(a, b),
      );
      delta = clickDelta(rows, fixPages(f), liveAt, now);
    }
    outcomes.push({
      niche: niche.get(f.site_id) ?? "general",
      kind: "agent",
      variant: f.agent,
      success: fixSucceeded(f.status, delta),
      uplift: delta?.uplift ?? null,
    });
  }

  const experiments = await all<ExperimentRow>((a, b) =>
    db
      .from("experiments")
      .select("site_id, kind, variant, result")
      .in("kind", ["title", "format", "fix_outcome"])
      .not("result", "is", null)
      .order("id")
      .range(a, b),
  );
  for (const x of experiments) {
    const n = niche.get(x.site_id) ?? "general";
    const r = x.result ?? {};
    if (x.kind === "fix_outcome") {
      // decide_approval writes one row per rejection: a trial the agent lost.
      const agent = x.variant?.agent;
      if (r.decision === "rejected" && typeof agent === "string")
        outcomes.push({ niche: n, kind: "agent", variant: agent, success: false, uplift: null });
      continue;
    }
    const v = x.variant ?? {};
    const variant = [v.format, v.name, v.style, v.variant].find(
      (s): s is string => typeof s === "string" && s.trim() !== "",
    );
    const uplift = typeof r.uplift === "number" && Number.isFinite(r.uplift) ? r.uplift : null;
    const success =
      typeof r.success === "boolean"
        ? r.success
        : typeof r.won === "boolean"
          ? r.won
          : uplift !== null
            ? uplift > 0
            : null;
    if (!variant || success === null) continue; // still running or not measured: no guessed result
    outcomes.push({ niche: n, kind: x.kind, variant: variant.trim().toLowerCase(), success, uplift });
  }
  return outcomes;
}

export async function learningJob(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, emitter: e } = ctx;
  // Our own product improvement across every client, not work on this client's site.
  await e?.status("Strategist", "working", "Learning from results across all clients", {
    progress: 0.2,
    internal: true,
  });
  const rows = aggregatePlaybook(await collectOutcomes(db));
  const updatedAt = new Date().toISOString();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from("playbook").upsert(
      rows.slice(i, i + 500).map((r) => ({ ...r, updated_at: updatedAt })),
      { onConflict: "niche,kind,variant" },
    );
    if (error) throw new Error(`could not update the playbook: ${error.message}`);
  }
  const niches = new Set(rows.map((r) => r.niche)).size;
  await e?.status(
    "Strategist",
    "idle",
    rows.length
      ? `Playbook updated: ${rows.length} patterns across ${niches} niches`
      : "No finished results to learn from yet",
    {
      internal: true,
      payload: { phase: "done", capability: "C13", rows: rows.length },
    },
  );
  return { rows: rows.length, niches };
}
