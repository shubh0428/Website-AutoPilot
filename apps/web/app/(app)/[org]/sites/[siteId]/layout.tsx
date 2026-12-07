import { isAgentName } from "@autopilot/core";
import { canAdmin, canApprove, requireSite } from "@/lib/auth";
import { toMs } from "@/lib/format";
import { supabaseServer } from "@/lib/supabase/server";
import { clientAlerts } from "@/components/alerts/client-alerts";
import { LiveAlerts } from "@/components/alerts/live-alerts";
import type { AgentEventRow } from "@/lib/rows";
import { KillSwitchBanner } from "@/components/kill-switch";
import type { NotificationItem } from "@/components/notification-bell";
import { designIsOn } from "@/components/design/load";
import { SiteNav } from "@/components/site-nav";
import { TopBar } from "@/components/top-bar";
import { resolveWhiteLabel, whiteLabelStyle } from "@/lib/white-label";

export default async function SiteLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ org: string; siteId: string }>;
}) {
  const { org, siteId } = await params;
  const basePath = `/${org}/sites/${siteId}`;
  const sb = await supabaseServer();
  // RLS scopes these to members, so they run alongside the membership check instead of after it.
  const [ctx, { data: waiting, count: pending }, { data: alerts }] = await Promise.all([
    requireSite(org, siteId),
    sb
      .from("approvals")
      .select("id, created_at, fix_id, fixes(title_plain, agent)", { count: "exact" })
      .eq("site_id", siteId)
      .eq("status", "pending")
      .order("created_at", { ascending: false })
      .limit(8),
    sb
      .from("agent_events")
      .select("id, site_id, agent, kind, message_plain, created_at, payload")
      .eq("site_id", siteId)
      .in("kind", ["waiting_approval", "error", "finding", "published", "rolled_back"])
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  // Pending approvals come from the approvals table so decided ones drop off. Agent events add errors and
  // waiting approval events that are not tied to a change (those with a fix_id are covered above).
  const notifications: NotificationItem[] = [
    ...(waiting ?? []).flatMap((a) => {
      const fix = a.fixes as unknown as { title_plain: string; agent: string } | null;
      return fix && isAgentName(fix.agent)
        ? [
            {
              id: a.id as string,
              agent: fix.agent,
              kind: "waiting_approval" as const,
              message: fix.title_plain,
              createdAt: a.created_at as string,
              href: `${basePath}/approvals`,
            },
          ]
        : [];
    }),
    ...(alerts ?? [])
      .filter((e) => isAgentName(e.agent))
      // An approval already listed above is not repeated here.
      .filter((e) => e.kind !== "waiting_approval" || !e.payload?.fix_id)
      .flatMap((e): NotificationItem[] => {
        if (e.kind === "error")
          return [
            {
              id: e.id as string,
              agent: e.agent,
              kind: "error" as const,
              message: e.message_plain as string,
              createdAt: e.created_at as string,
              href: `${basePath}/agents?agent=${e.agent}`,
            },
          ];
        // The same rules and wording the popups use, so the bell is the history of what popped up.
        const [alert] = clientAlerts([e as unknown as AgentEventRow], basePath);
        return alert
          ? [
              {
                id: alert.id,
                agent: e.agent,
                kind: alert.kind,
                message: alert.message,
                createdAt: alert.createdAt,
                href: alert.href,
              },
            ]
          : [];
      }),
  ]
    .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt))
    .slice(0, 10);

  const brand = resolveWhiteLabel(ctx.org.plan, ctx.org.white_label);
  return (
    // Agency white label: brand name, logo and accent across the whole site shell.
    <div className="min-h-dvh" style={whiteLabelStyle(brand)}>
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
        <TopBar
          orgSlug={org}
          orgName={ctx.org.name}
          site={{
            id: ctx.site.id,
            domain: ctx.site.domain,
            autopilotEnabled: ctx.site.autopilot_enabled,
            killSwitch: ctx.site.kill_switch,
          }}
          sites={ctx.sites}
          basePath={basePath}
          email={ctx.email}
          canAdmin={canAdmin(ctx.role)}
          canRun={canApprove(ctx.role)}
          notifications={notifications}
          brand={{ name: brand.name, logoUrl: brand.logoUrl }}
        />
        <div className="mx-auto max-w-[1600px] px-4 md:px-6">
          <SiteNav basePath={basePath} pendingApprovals={pending ?? 0} designEnabled={designIsOn(ctx.site)} />
        </div>
      </header>
      {/* Popups for the few moments on this site worth interrupting someone for. Every site gets these;
          nothing here is specific to one brand. */}
      <LiveAlerts siteId={siteId} basePath={basePath} />
      {ctx.site.kill_switch ? (
        <KillSwitchBanner siteId={siteId} domain={ctx.site.domain} canAdmin={canAdmin(ctx.role)} />
      ) : null}
      <main className="mx-auto max-w-[1600px] px-4 py-6 md:px-6">{children}</main>
    </div>
  );
}
