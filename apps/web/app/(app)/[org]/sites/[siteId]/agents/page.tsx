import type { Metadata } from "next";
import { AGENT_NAMES, type AgentName } from "@autopilot/core";
import { AgentFloor } from "@/components/agent-floor";
import { canAdmin, canApprove, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import type { AgentEventRow, AgentStatusRow } from "@/lib/rows";
import { startJob } from "../actions";

export const metadata: Metadata = { title: "Agent floor" };

export default async function AgentsPage({ params }: { params: Promise<{ org: string; siteId: string }> }) {
  const { org, siteId } = await params;
  const sb = await supabaseServer();
  const since = new Date(Date.now() - 7 * 86_400_000);
  since.setUTCHours(0, 0, 0, 0);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  // RLS scopes every query to members, so they run alongside the membership check.
  const [ctx, { data: status }, { data: events }, { data: weekly }, { data: runs }] = await Promise.all([
    requireSite(org, siteId),
    sb.from("agent_status").select("*").eq("site_id", siteId),
    sb
      .from("agent_events")
      .select("*")
      .eq("site_id", siteId)
      .order("created_at", { ascending: false })
      .limit(60),
    sb
      .from("agent_events")
      .select("agent, created_at, kind")
      .eq("site_id", siteId)
      .in("kind", ["finding", "published"])
      .gte("created_at", since.toISOString())
      .limit(5000),
    sb
      .from("agent_runs")
      .select("agent, model, tokens_in, tokens_out, cost_usd")
      .eq("site_id", siteId)
      .gte("created_at", today.toISOString()),
  ]);

  // 7 day sparkline per agent: findings plus fixes per day.
  const spark: Partial<Record<AgentName, number[]>> = {};
  for (const name of AGENT_NAMES) spark[name] = Array(7).fill(0);
  for (const e of weekly ?? []) {
    const day = Math.floor((new Date(e.created_at).getTime() - since.getTime()) / 86_400_000);
    const row = spark[e.agent as AgentName];
    if (row && day >= 0 && day < 7) row[day]! += 1;
  }

  const usage: Partial<Record<AgentName, { model: string | null; tokens: number; costUsd: number }>> = {};
  for (const r of runs ?? []) {
    const u = (usage[r.agent as AgentName] ??= { model: null, tokens: 0, costUsd: 0 });
    u.model = r.model ?? u.model;
    u.tokens += (r.tokens_in ?? 0) + (r.tokens_out ?? 0);
    u.costUsd += Number(r.cost_usd ?? 0);
  }

  return (
    <div>
      <div className="mb-6">
        <h1 className="text-[24px] leading-8 font-semibold">Agent floor</h1>
        <p className="text-[14px] text-muted">22 specialists working on {ctx.site.domain}, live.</p>
      </div>
      <AgentFloor
        siteId={siteId}
        basePath={`/${org}/sites/${siteId}`}
        initialStatus={(status ?? []) as AgentStatusRow[]}
        initialEvents={(events ?? []) as AgentEventRow[]}
        spark={spark}
        usage={usage}
        isAdmin={canAdmin(ctx.role)}
        canRun={canApprove(ctx.role)}
        killSwitch={ctx.site.kill_switch}
        startJob={startJob}
      />
    </div>
  );
}
