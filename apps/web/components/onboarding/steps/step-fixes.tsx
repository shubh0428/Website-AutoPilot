import { supabaseServer } from "@/lib/supabase/server";
import { LiveConsole } from "@/components/console/live-console";
import type { AgentEventRow } from "@/lib/rows";
import { cn } from "@/components/ui/cn";
import { FIRST_FIX_RULES } from "@/app/(app)/onboarding/_lib/steps";
import { ActionButton } from "../action-button";
import { StepFooter } from "../step-footer";
import type { StepProps } from "./types";

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const SHOWN = 8;
const FIXABLE: ReadonlySet<string> = new Set(FIRST_FIX_RULES);

interface Row {
  id: string;
  title: string;
  ruleName: string;
  agent: string;
  page: string | null;
  severity: string;
  tier: "green" | "amber";
  fixable: boolean;
}

export async function StepFixes({ org, siteId, base, canEdit, ctx }: StepProps) {
  const sb = await supabaseServer();
  const [{ data: issues }, { data: overrides }, { data: runs }, { data: events }] = await Promise.all([
    sb
      .from("issues")
      .select("id, rule_id, title_plain, owner_agent, page_url, severity, rules(name, default_tier)")
      .eq("site_id", siteId)
      .in("status", ["open", "regressed"])
      .limit(1000),
    sb.from("rule_overrides").select("rule_id, tier, enabled").eq("site_id", siteId),
    sb
      .from("agent_runs")
      .select("status")
      .eq("site_id", siteId)
      .eq("job_type", "fix")
      .like("idempotency_key", "onboarding-fix-%"),
    // The live console starts from the last 60 steps, then keeps up over Realtime.
    sb
      .from("agent_events")
      .select("*")
      .eq("site_id", siteId)
      .order("created_at", { ascending: false })
      .limit(60),
  ]);
  const ov = new Map((overrides ?? []).map((o) => [o.rule_id as string, o]));
  const rows: Row[] = [];
  for (const i of issues ?? []) {
    const rule: unknown = i.rules;
    const ruleObj = rule && typeof rule === "object" ? (rule as Record<string, unknown>) : {};
    const o = ov.get(i.rule_id as string);
    if (o?.enabled === false) continue;
    const tier =
      (o?.tier as string | null) ?? (typeof ruleObj.default_tier === "string" ? ruleObj.default_tier : "red");
    if (tier !== "green" && tier !== "amber") continue;
    rows.push({
      id: i.id as string,
      title: i.title_plain as string,
      ruleName: typeof ruleObj.name === "string" ? ruleObj.name : (i.rule_id as string),
      agent: i.owner_agent as string,
      page: (i.page_url as string | null) ?? null,
      severity: i.severity as string,
      tier,
      fixable: FIXABLE.has(i.rule_id as string),
    });
  }
  rows.sort(
    (a, b) =>
      Number(b.fixable) - Number(a.fixable) ||
      (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9),
  );
  const fixable = rows.filter((r) => r.fixable).length;
  const queued = runs?.length ?? 0;
  const strict = ctx.site.approval_mode === "strict";

  return (
    <>
      <section aria-labelledby="first-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="first-h" className="text-[16px] font-semibold">
              Fixed first
            </h2>
            <p className="text-[13px] text-muted">
              <span className="tabular">{rows.length}</span> Green and Amber problems are open;{" "}
              <span className="tabular">{fixable}</span> of them have an automatic fix.
            </p>
          </div>
          {queued ? (
            <p className="text-[14px] text-ok">
              <span className="tabular">{queued}</span> {queued === 1 ? "fix" : "fixes"} started
            </p>
          ) : (
            <ActionButton
              action="startFixing"
              org={org}
              siteId={siteId}
              label="Start fixing"
              disabled={!canEdit || fixable === 0}
            />
          )}
        </div>
        {rows.length ? (
          <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line bg-surface">
            {rows.slice(0, SHOWN).map((r) => (
              <li
                key={r.id}
                data-issue={r.id}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <span
                  className={cn(
                    "inline-flex h-6 w-fit shrink-0 items-center rounded-full border px-2 text-[12px] font-medium",
                    r.tier === "green" ? "border-ok/50 text-ok" : "border-warn/60 text-warn",
                  )}
                >
                  {r.tier === "green" ? "Green" : "Amber"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[14px] font-medium">{r.title}</p>
                  <p className="truncate text-[13px] text-muted">
                    {r.ruleName}. {r.agent} fixes it{r.fixable ? "" : " by hand, later"}
                    {r.page ? <span className="font-mono"> {r.page}</span> : null}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-muted">
            No Green or Amber problems are open yet. If the scan from step 2 is still running, they appear
            here when it finishes.
          </p>
        )}
      </section>

      <LiveConsole
        siteId={siteId}
        initialEvents={(events ?? []) as AgentEventRow[]}
        title="What the agents are doing"
        className="max-w-[760px]"
        logClassName="max-h-[320px]"
      />

      <section
        aria-labelledby="mode-h"
        className="max-w-[760px] rounded-[10px] border border-line bg-surface p-4"
      >
        <h2 id="mode-h" className="text-[16px] font-semibold">
          {strict ? "Month one: every change waits for you" : "How changes go live"}
        </h2>
        <p className="mt-1 text-[14px] text-muted">
          {strict
            ? "For the first month the approval mode is strict: Green changes ship only after your click, just like Amber. After 30 days and at least 10 approved fixes with no rollback, you can switch to standard in Settings, where Green ships on its own and Amber waits for one click. Red always waits for a person."
            : "Green changes ship on their own once the Judge passes them; Amber waits for one click from your approver. Red always waits for a person."}
        </p>
      </section>

      <StepFooter org={org} siteId={siteId} step={7} backHref={`${base}/6`} canEdit={canEdit} />
    </>
  );
}
