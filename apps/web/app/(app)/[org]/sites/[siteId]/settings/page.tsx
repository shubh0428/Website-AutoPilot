import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { canAdmin, requireSite } from "@/lib/auth";
import { supabaseServer } from "@/lib/supabase/server";
import { cn } from "@/components/ui/cn";
import { ApprovalModePicker } from "@/components/settings/approval-mode";
import { RuleTiers, type OverrideRow, type RuleRow } from "@/components/settings/rule-tiers";
import { BudgetForm } from "@/components/settings/budget";
import { AutoMerge } from "@/components/settings/auto-merge";
import { PasswordSetting } from "@/components/settings/password";
import { Team, type InviteRow, type MemberRow } from "@/components/settings/team";
import { KillSwitch } from "@/components/settings/kill-switch";
import { AuditFilters } from "@/components/settings/audit-filters";
import { actionLabel, actorLabel, reasonLabel, targetLabel } from "@/components/settings/audit-labels";

export const metadata: Metadata = { title: "Settings" };

const PAGE_SIZE = 20;

const SECTIONS = [
  { id: "approval", label: "Approval mode" },
  { id: "rules", label: "Tiers per rule" },
  { id: "budget", label: "Budget" },
  { id: "auto-merge", label: "Auto merge" },
  { id: "team", label: "Team" },
  { id: "password", label: "Your password" },
  { id: "kill-switch", label: "Kill switch" },
  { id: "audit", label: "Audit log" },
] as const;

interface AuditRow {
  id: string;
  created_at: string;
  actor: string;
  action: string;
  target: string | null;
  reason: string | null;
  link: string | null;
}

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ org: string; siteId: string }>;
  searchParams: Promise<{ actor?: string; action?: string; page?: string }>;
}) {
  const { org, siteId } = await params;
  const sp = await searchParams;
  const ctx = await requireSite(org, siteId);
  const sb = await supabaseServer();
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const page = Math.max(1, Math.floor(Number(sp.page) || 1));
  const scope = `site_id.eq.${siteId},and(site_id.is.null,org_id.eq.${ctx.org.id})`;

  let auditQuery = sb
    .from("audit_log")
    .select("id, created_at, actor, action, target, reason, link", { count: "exact" })
    .or(scope)
    .order("created_at", { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (sp.actor) auditQuery = auditQuery.eq("actor", sp.actor);
  if (sp.action) auditQuery = auditQuery.eq("action", sp.action);

  const [
    { data: site },
    { data: rules },
    { data: overrides },
    { data: runs },
    { data: members },
    { data: invites },
    { data: github },
    { data: audit, count: auditCount },
    { data: auditFacets },
    { data: memberEmails },
  ] = await Promise.all([
    sb
      .from("sites")
      .select("name, approval_mode, daily_budget_usd, auto_merge, kill_switch")
      .eq("id", siteId)
      .single(),
    sb.from("rules").select("id, family, name, default_tier, owner_agents").order("id"),
    sb.from("rule_overrides").select("rule_id, tier, enabled").eq("site_id", siteId),
    sb.from("agent_runs").select("cost_usd").eq("site_id", siteId).gte("created_at", today.toISOString()),
    sb
      .from("org_members")
      .select("id, user_id, role, created_at")
      .eq("org_id", ctx.org.id)
      .order("created_at"),
    sb
      .from("org_invites")
      .select("id, email, role, created_at")
      .eq("org_id", ctx.org.id)
      .is("accepted_at", null)
      .order("created_at", { ascending: false }),
    sb.from("connections").select("status").eq("site_id", siteId).eq("type", "github").maybeSingle(),
    auditQuery,
    sb
      .from("audit_log")
      .select("actor, action")
      .or(scope)
      .order("created_at", { ascending: false })
      .limit(1000),
    sb.rpc("org_member_emails", { _org: ctx.org.id }),
  ]);

  const editable = canAdmin(ctx.role);
  const spent = (runs ?? []).reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);
  const facets = (auditFacets ?? []) as { actor: string; action: string }[];
  const emails: Record<string, string> = Object.fromEntries(
    ((memberEmails ?? []) as { user_id: string; email: string }[]).map((m) => [m.user_id, m.email]),
  );
  const actors = [...new Set(facets.map((f) => f.actor))]
    .map((a) => ({ value: a, label: actorLabel(a, ctx.userId, emails) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const actions = [...new Set(facets.map((f) => f.action))]
    .map((a) => ({ value: a, label: actionLabel(a) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const auditRows = (audit ?? []) as AuditRow[];
  const totalPages = Math.max(1, Math.ceil((auditCount ?? 0) / PAGE_SIZE));
  const base = `/${org}/sites/${siteId}/settings`;
  const pageHref = (p: number) => {
    const q = new URLSearchParams();
    if (sp.actor) q.set("actor", sp.actor);
    if (sp.action) q.set("action", sp.action);
    if (p > 1) q.set("page", String(p));
    const qs = q.toString();
    return `${qs ? `${base}?${qs}` : base}#audit`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-[24px] leading-8 font-semibold">Settings</h1>
        <p className="max-w-[68ch] text-[14px] text-muted">
          How much the agents may do on {ctx.site.domain} without asking, what they may spend, who is on the
          team and everything that happened.
          {editable ? null : " You can read these settings; only owners and admins can change them."}
        </p>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[180px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-32 lg:self-start">
          <ul className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:flex-col lg:overflow-visible">
            {SECTIONS.map((s) => (
              <li key={s.id} className="shrink-0">
                <a
                  href={`#${s.id}`}
                  className="touch-target inline-flex h-8 items-center rounded-[8px] px-2.5 text-[13px] text-muted hover:bg-surface-2 hover:text-fg lg:w-full"
                >
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-12">
          <Section id="approval" title="Approval mode" plain="Who has to say yes before a change goes live.">
            <ApprovalModePicker
              siteId={siteId}
              mode={(site?.approval_mode ?? "strict") as "strict" | "standard" | "trusted"}
              canEdit={editable}
            />
          </Section>

          <Section
            id="rules"
            title="Tiers per rule"
            plain="Each of the 32 problems the agents fix has a risk tier. Raise a rule to make it wait for you, lower it to let it ship, or switch it off for this site."
          >
            <RuleTiers
              siteId={siteId}
              rules={(rules ?? []) as RuleRow[]}
              overrides={(overrides ?? []) as OverrideRow[]}
              canEdit={editable}
            />
          </Section>

          <Section
            id="budget"
            title="Budget"
            plain="A daily cap on what the agents spend on AI models and tools for this site."
          >
            <BudgetForm
              siteId={siteId}
              budget={Number(site?.daily_budget_usd ?? 5)}
              spentToday={spent}
              canEdit={editable}
            />
          </Section>

          <Section
            id="auto-merge"
            title="Auto merge"
            plain="For sites connected through GitHub: whether safe pull requests can merge without a click."
          >
            <AutoMerge
              siteId={siteId}
              on={Boolean(site?.auto_merge)}
              canEdit={editable}
              githubConnected={github?.status === "connected"}
              approvalMode={site?.approval_mode ?? "strict"}
            />
          </Section>

          <Section
            id="team"
            title="Team"
            plain={`People in ${ctx.org.name}. Access covers every site in the workspace.`}
          >
            <Team
              orgId={ctx.org.id}
              members={(members ?? []) as MemberRow[]}
              invites={(invites ?? []) as InviteRow[]}
              myRole={ctx.role}
              userId={ctx.userId}
              emails={emails}
            />
          </Section>

          <Section
            id="password"
            title="Your password"
            plain="Sign in from any device without waiting for an email."
          >
            <PasswordSetting />
          </Section>

          <Section id="kill-switch" title="Kill switch" plain="Stop everything on this site with one button.">
            <KillSwitch
              siteId={siteId}
              siteName={site?.name ?? ctx.site.name}
              on={Boolean(site?.kill_switch)}
              canEdit={editable}
            />
          </Section>

          <Section
            id="audit"
            title="Audit log"
            plain="Every approval, pause, kill switch and workspace change, newest first. Entries can never be edited or deleted."
          >
            <div className="flex flex-col gap-3">
              <AuditFilters actors={actors} actions={actions} />
              {auditRows.length === 0 ? (
                <p className="rounded-[10px] border border-line bg-surface p-4 text-[14px] text-muted">
                  {sp.actor || sp.action
                    ? "Nothing matches these filters."
                    : "Nothing recorded yet. Approvals, pauses and kill switch changes appear here as they happen."}
                </p>
              ) : (
                <ol className="divide-y divide-line overflow-hidden rounded-[10px] border border-line bg-surface">
                  {auditRows.map((r) => (
                    <li
                      key={r.id}
                      className="grid gap-x-4 gap-y-1 px-4 py-3 text-[13px] md:grid-cols-[150px_220px_minmax(0,1fr)]"
                    >
                      <time
                        dateTime={r.created_at}
                        className="tabular font-mono text-[12px] text-muted md:pt-px"
                      >
                        {new Date(r.created_at).toLocaleString("en-GB", {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "UTC",
                        })}{" "}
                        UTC
                      </time>
                      <span className="min-w-0 truncate font-medium">
                        {actorLabel(r.actor, ctx.userId, emails)}
                      </span>
                      <span className="min-w-0">
                        {actionLabel(r.action)}
                        {targetLabel(r.action, r.target) ? (
                          <span className="text-muted">: {targetLabel(r.action, r.target)}</span>
                        ) : null}
                        {r.reason ? <span className="block text-muted">{reasonLabel(r.reason)}</span> : null}
                        {r.link && /^(https:\/\/|\/[^/])/.test(r.link) ? (
                          <a
                            href={r.link}
                            target="_blank"
                            rel="noreferrer"
                            className="touch-target inline-flex min-h-6 items-center gap-1 underline underline-offset-4"
                          >
                            Open the change
                            <ExternalLink aria-hidden className="size-3.5" />
                          </a>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              <nav aria-label="Audit log pages" className="flex items-center gap-2">
                <PageLink href={pageHref(page - 1)} disabled={page <= 1} label="Newer entries">
                  <ChevronLeft aria-hidden className="size-4" />
                </PageLink>
                <span className="tabular text-[13px] text-muted">
                  Page {Math.min(page, totalPages)} of {totalPages}, {auditCount ?? 0}{" "}
                  {auditCount === 1 ? "entry" : "entries"}
                </span>
                <PageLink href={pageHref(page + 1)} disabled={page >= totalPages} label="Older entries">
                  <ChevronRight aria-hidden className="size-4" />
                </PageLink>
              </nav>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Section({
  id,
  title,
  plain,
  children,
}: {
  id: string;
  title: string;
  plain: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="flex scroll-mt-32 flex-col gap-4">
      <div>
        <h2 id={`${id}-h`} className="text-[20px] leading-7 font-semibold">
          {title}
        </h2>
        <p className="max-w-[68ch] text-[14px] text-muted">{plain}</p>
      </div>
      {children}
    </section>
  );
}

function PageLink({
  href,
  disabled,
  label,
  children,
}: {
  href: string;
  disabled: boolean;
  label: string;
  children: React.ReactNode;
}) {
  const cls = "touch-target grid size-8 place-items-center rounded-[8px] border border-line";
  if (disabled)
    return (
      <span aria-hidden className={cn(cls, "text-muted opacity-50")}>
        {children}
      </span>
    );
  return (
    <Link
      href={href}
      replace
      scroll={false}
      aria-label={label}
      className={cn(cls, "hover:border-line-strong")}
    >
      {children}
    </Link>
  );
}
