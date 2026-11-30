import { SCORES, type AgentName, type AgentState } from "@autopilot/core";
import { supabaseServer } from "@/lib/supabase/server";
import type { AgentEventRow } from "@/lib/rows";
import { ProofTag } from "@/components/scan/proof-tag";
import { formatScore } from "@/components/home/score-format";
import { ActionButton } from "../action-button";
import { ScanProgress, type ScanAgent } from "../scan-progress";
import { StepFooter } from "../step-footer";
import type { StepProps } from "./types";

const SCAN_AGENTS: AgentName[] = ["Scout", "Lens", "Doctor"];
const SHOWN = ["bot_readability", "site_health"] as const;

/** Step 1 once the site exists: the address is saved and the scan is under way. */
export function StepUrl({ ctx, org, siteId, canEdit }: StepProps) {
  return (
    <>
      <div className="flex max-w-[640px] flex-col gap-1 rounded-[10px] border border-line bg-surface p-4">
        <p className="text-[13px] text-muted">Your website</p>
        <p className="font-mono text-[14px] break-all">{ctx.site.url}</p>
        <p className="mt-2 text-[14px] text-muted">
          Saved. To set up a different site, add it from the start page of the setup.
        </p>
      </div>
      <StepFooter org={org} siteId={siteId} step={1} backHref={null} canEdit={canEdit} />
    </>
  );
}

export async function StepScan({ org, siteId, base, canEdit }: StepProps) {
  const sb = await supabaseServer();
  const [{ data: run }, { data: statuses }, { data: score }, { data: issues }, { data: events }] =
    await Promise.all([
      sb
        .from("agent_runs")
        .select("id, status, error_plain")
        .eq("site_id", siteId)
        .eq("job_type", "full_scan")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      sb
        .from("agent_status")
        .select("agent, state, current_task_plain, progress")
        .eq("site_id", siteId)
        .in("agent", SCAN_AGENTS),
      sb
        .from("scores_daily")
        .select("date, bot_readability, site_health")
        .eq("site_id", siteId)
        .order("date", { ascending: false })
        .limit(1)
        .maybeSingle(),
      sb
        .from("issues")
        .select("severity")
        .eq("site_id", siteId)
        .in("status", ["open", "regressed"])
        .limit(2000),
      // The live console starts from the last 60 steps, then keeps up over Realtime.
      sb
        .from("agent_events")
        .select("*")
        .eq("site_id", siteId)
        .order("created_at", { ascending: false })
        .limit(60),
    ]);

  const agents: ScanAgent[] = SCAN_AGENTS.map((agent) => {
    const s = (statuses ?? []).find((r) => r.agent === agent);
    return {
      agent,
      state: (s?.state as AgentState | undefined) ?? "idle",
      task: (s?.current_task_plain as string | null | undefined) ?? null,
      progress: (s?.progress as number | null | undefined) ?? null,
    };
  });
  const status = (run?.status as string | undefined) ?? null;
  const done = status === "succeeded";
  const failed = status === "failed" || status === "cancelled";
  const count = issues?.length ?? 0;
  const serious = (issues ?? []).filter((i) => i.severity === "critical" || i.severity === "high").length;

  return (
    <>
      <ScanProgress
        key={status ?? "none"}
        siteId={siteId}
        runId={(run?.id as string | undefined) ?? null}
        runStatus={status}
        agents={agents}
        initialEvents={(events ?? []) as AgentEventRow[]}
      />

      {!run ? (
        <div className="flex flex-col items-start gap-3 rounded-[10px] border border-line bg-surface p-4">
          <p className="text-[14px]">No scan has started for this site yet.</p>
          <ActionButton
            action="rerunScan"
            org={org}
            siteId={siteId}
            label="Start the scan"
            disabled={!canEdit}
          />
        </div>
      ) : failed ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-[10px] border border-bad/60 p-4">
          <p className="text-[14px] text-bad">
            {(run.error_plain as string | null) ?? "The scan stopped before it finished."}
          </p>
          <ActionButton action="rerunScan" org={org} siteId={siteId} label="Scan again" disabled={!canEdit} />
        </div>
      ) : !done ? (
        <p className="max-w-[64ch] text-[14px] text-muted">
          A full scan reads up to 200 pages, so it takes a few minutes. You can carry on with the next steps
          while it runs: the scores appear here and on your dashboard when it finishes.
        </p>
      ) : null}

      {done && score ? (
        <section aria-labelledby="first-results-h" className="flex flex-col gap-3">
          <h2 id="first-results-h" className="text-[16px] font-semibold">
            What the scan found
          </h2>
          <div className="grid gap-3 md:grid-cols-[1.2fr_1fr_1fr]">
            <div
              className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-4"
              data-score="issues"
            >
              <p className="text-[13px] text-muted">Problems found</p>
              <p className="tabular text-[32px] leading-10 font-semibold">{count}</p>
              <p className="text-[13px] text-muted">
                <span className="tabular">{serious}</span> of them serious. Doctor ranked them; the first
                fixes are chosen in step 7.
              </p>
            </div>
            {SHOWN.map((key) => {
              const meta = SCORES.find((s) => s.key === key)!;
              const raw = score[key];
              const value = raw === null || raw === undefined ? null : Number(raw);
              return (
                <div
                  key={key}
                  data-score={key}
                  className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[13px] font-medium text-muted">{meta.label}</h3>
                    {/* Same labels as the dashboard: the readability ratio is an estimate, health is counted. */}
                    <ProofTag verified={key !== "bot_readability"} />
                  </div>
                  <p className="tabular text-[32px] leading-10 font-semibold">
                    {value === null ? "Not measured" : formatScore(meta.unit, value)}
                  </p>
                  <p className="text-[13px] text-muted">{meta.plain}.</p>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <StepFooter
        org={org}
        siteId={siteId}
        step={2}
        backHref={`${base}/1`}
        canEdit={canEdit}
        note={done ? undefined : "You can continue while the scan runs."}
      />
    </>
  );
}
