import { SCORES, type ScoreKey } from "@autopilot/core";
import { supabaseServer } from "@/lib/supabase/server";
import { formatScore } from "@/components/home/score-format";
import { ProofTag } from "@/components/scan/proof-tag";
import { ActionButton } from "../action-button";
import { StepFooter } from "../step-footer";
import type { StepProps } from "./types";

// Same labels and unlock lines as the dashboard home, so the baseline reads the same in both places.
const ESTIMATED: Partial<Record<ScoreKey, true>> = { bot_readability: true, lcp_ms: true };
const MISSING: Record<ScoreKey, string> = {
  bot_readability: "Lens measures this on the first full scan.",
  site_health: "Appears after the first full scan runs the problem library.",
  ai_sov: "Oracle's first AI answer panel measures this.",
  citation_share: "Oracle's first AI answer panel measures this.",
  fact_conflicts: "Ledger counts this once your facts are confirmed.",
  lcp_ms: "Sprinter measures this with Lighthouse on the next full scan.",
  avg_position: "Connect Search Console to see rankings. Radar needs it.",
  click_rate: "Connect Search Console to see how often people click. Radar needs it.",
};

const PANEL_STATE: Record<string, string> = {
  queued: "Queued: Oracle asks AI assistants your buyers' questions next.",
  running: "Running: Oracle is asking AI assistants your buyers' questions.",
  waiting: "Running: Oracle is asking AI assistants your buyers' questions.",
  succeeded: "Done: the first AI answers are saved in AI answers.",
  failed: "The panel stopped before it finished. Run it again.",
  cancelled: "The panel was stopped. Run it again.",
};

export async function StepBaseline({ org, siteId, base, canEdit }: StepProps) {
  const sb = await supabaseServer();
  const [{ data: baseline }, { data: first }, { data: panel }] = await Promise.all([
    sb.from("scores_daily").select("*").eq("site_id", siteId).eq("is_baseline", true).limit(1).maybeSingle(),
    sb.from("scores_daily").select("*").eq("site_id", siteId).order("date").limit(1).maybeSingle(),
    sb
      .from("agent_runs")
      .select("status")
      .eq("site_id", siteId)
      .eq("job_type", "oracle_panel")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const row: Record<string, unknown> | null = baseline ?? first ?? null;
  const panelStatus = typeof panel?.status === "string" ? panel.status : null;
  const date = typeof row?.date === "string" ? row.date : null;

  return (
    <>
      <p className="max-w-[68ch] text-[14px] text-muted">
        {date
          ? `These are your starting numbers from ${new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}. Every weekly report shows how far each one has moved from here.`
          : "Your starting numbers appear here when the full scan from step 2 finishes. Every weekly report shows how far each one has moved from them."}
      </p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {SCORES.map((meta, i) => {
          const raw = row?.[meta.key];
          const value = raw === null || raw === undefined || raw === "" ? null : Number(raw);
          return (
            <li
              key={meta.key}
              data-baseline={meta.key}
              className={
                i < 2
                  ? "flex flex-col gap-1 rounded-[10px] border border-line-strong bg-surface p-4 xl:col-span-2"
                  : "flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-4"
              }
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold">{meta.label}</h2>
                {value !== null ? <ProofTag verified={!ESTIMATED[meta.key]} /> : null}
              </div>
              <p
                className={
                  value === null ? "text-[14px] text-muted" : "tabular text-[24px] leading-8 font-semibold"
                }
              >
                {value === null ? "Not measured yet" : formatScore(meta.unit, value)}
              </p>
              <p className="text-[13px] text-muted">
                {meta.plain}. {value === null ? MISSING[meta.key] : null}
              </p>
            </li>
          );
        })}
      </ul>
      <section
        aria-labelledby="panel-h"
        className="flex flex-col items-start gap-2 rounded-[10px] border border-line bg-surface p-4"
      >
        <h2 id="panel-h" className="text-[16px] font-semibold">
          First AI answer panel
        </h2>
        <p className="text-[14px] text-muted">
          {panelStatus ? (PANEL_STATE[panelStatus] ?? "Queued.") : "Not started yet."} It sets the starting
          point for AI Share of Voice and Citation Share.
        </p>
        {!panelStatus || panelStatus === "failed" || panelStatus === "cancelled" ? (
          <ActionButton
            action="runOraclePanel"
            org={org}
            siteId={siteId}
            label="Run the AI panel"
            disabled={!canEdit}
          />
        ) : null}
      </section>
      <StepFooter org={org} siteId={siteId} step={6} backHref={`${base}/5`} canEdit={canEdit} />
    </>
  );
}
