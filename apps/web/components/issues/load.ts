import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Severity, Tier } from "@autopilot/core";
import { agentOf, isIssueStatus, isTier, parseEvidence, type IssueFix, type IssueView } from "./meta";

interface IssueRow {
  id: string;
  rule_id: string;
  severity: Severity;
  title_plain: string;
  page_url: string | null;
  evidence: unknown;
  verified: boolean;
  status: string;
  owner_agent: string;
  first_seen_at: string;
  last_seen_at: string;
  rules: { family: string; name: string; cost_text: string; default_tier: Tier } | null;
}

interface FixRow {
  id: string;
  issue_id: string;
  status: string;
  title_plain: string;
  pr_url: string | null;
  preview_url: string | null;
}

/**
 * Every issue on the site as the signed in user sees it (RLS), with its effective tier
 * (the site's rule override, else the rule default) and its most recent fix.
 */
export async function loadIssues(sb: SupabaseClient, siteId: string): Promise<IssueView[]> {
  const [{ data: issues }, { data: overrides }, { data: fixes }] = await Promise.all([
    sb
      .from("issues")
      .select(
        "id, rule_id, severity, title_plain, page_url, evidence, verified, status, owner_agent, first_seen_at, last_seen_at, rules(family, name, cost_text, default_tier)",
      )
      .eq("site_id", siteId)
      .order("last_seen_at", { ascending: false })
      .limit(2000),
    sb.from("rule_overrides").select("rule_id, tier").eq("site_id", siteId),
    sb
      .from("fixes")
      .select("id, issue_id, status, title_plain, pr_url, preview_url")
      .eq("site_id", siteId)
      .not("issue_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(2000),
  ]);

  const tierOverride = new Map<string, Tier>();
  for (const o of (overrides ?? []) as { rule_id: string; tier: string | null }[])
    if (isTier(o.tier)) tierOverride.set(o.rule_id, o.tier);

  const fixByIssue = new Map<string, IssueFix>();
  for (const f of (fixes ?? []) as FixRow[]) {
    if (fixByIssue.has(f.issue_id)) continue; // newest first
    fixByIssue.set(f.issue_id, {
      id: f.id,
      status: f.status,
      title: f.title_plain,
      prUrl: f.pr_url,
      previewUrl: f.preview_url,
    });
  }

  return ((issues ?? []) as unknown as IssueRow[]).map((r) => ({
    id: r.id,
    ruleId: r.rule_id,
    ruleName: r.rules?.name ?? r.rule_id,
    family: r.rules?.family ?? "Other",
    costText: r.rules?.cost_text ?? "",
    severity: r.severity,
    title: r.title_plain,
    pageUrl: r.page_url,
    owner: agentOf(r.owner_agent),
    ownerName: r.owner_agent,
    tier: tierOverride.get(r.rule_id) ?? r.rules?.default_tier ?? "amber",
    status: isIssueStatus(r.status) ? r.status : "open",
    evidence: parseEvidence(r.evidence, r.verified),
    firstSeenAt: r.first_seen_at,
    lastSeenAt: r.last_seen_at,
    fix: fixByIssue.get(r.id) ?? null,
  }));
}
