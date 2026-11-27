"use client";
import Link from "next/link";
import { TIER_LABEL } from "@autopilot/core/tiers";
import { ArrowRight, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { pagePath, shortDate, type IssueStatus, type IssueView } from "./meta";
import { EvidenceBody, OwnerAgent, SeverityBadge, StatusBadge, TierMark } from "./parts";

const FIX_STATUS: Record<string, string> = {
  drafting: "Being drafted",
  testing: "Being tested",
  failed: "Failed its checks",
  awaiting_approval: "Waiting for your approval",
  approved: "Approved, about to publish",
  publishing: "Publishing",
  live: "Live",
  rolled_back: "Rolled back",
};

function External({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="touch-target inline-flex h-8 items-center gap-1.5 rounded-[8px] text-[13px] font-medium text-accent underline-offset-4 hover:underline"
    >
      {children}
      <ExternalLink aria-hidden className="size-3.5" />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function Internal({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      className="touch-target inline-flex h-8 items-center gap-1.5 rounded-[8px] text-[13px] font-medium text-accent underline-offset-4 hover:underline"
    >
      {children}
      <ArrowRight aria-hidden className="size-3.5" />
    </Link>
  );
}

/** Full issue: what it is, what it costs, who owns it, the fix in flight and every piece of evidence. */
export function IssueDrawer({
  issue,
  status,
  basePath,
  canEdit,
  busy,
  onClose,
  onSetStatus,
}: {
  issue: IssueView | null;
  status: IssueStatus | null;
  basePath: string;
  canEdit: boolean;
  busy: boolean;
  onClose: () => void;
  onSetStatus: (issue: IssueView, status: IssueStatus) => void;
}) {
  return (
    <Drawer
      open={!!issue}
      onClose={onClose}
      title={issue?.title ?? "Issue"}
      description={issue ? `${issue.ruleId}, ${issue.ruleName}` : undefined}
    >
      {issue && status ? (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-2">
            <SeverityBadge severity={issue.severity} />
            <StatusBadge status={status} />
            <TierMark tier={issue.tier} className="ml-1 text-muted" />
          </div>

          {issue.costText ? (
            <section aria-labelledby="issue-cost">
              <h3 id="issue-cost" className="text-[13px] font-medium text-muted">
                What it costs you
              </h3>
              <p className="mt-1 text-[14px]">{issue.costText}</p>
            </section>
          ) : null}

          <dl className="grid grid-cols-[112px_1fr] gap-x-4 gap-y-2.5 text-[13px]">
            <dt className="text-muted">Problem type</dt>
            <dd>
              <span className="font-mono text-[12px]">{issue.ruleId}</span> {issue.ruleName}, {issue.family}
            </dd>
            <dt className="text-muted">Page</dt>
            <dd className="min-w-0 break-all">
              {issue.pageUrl ? (
                <a
                  href={issue.pageUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="font-mono text-[12px] underline-offset-4 hover:underline"
                >
                  {pagePath(issue.pageUrl)}
                  <ExternalLink aria-hidden className="ml-1 inline size-3 align-[-1px]" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                "Whole site"
              )}
            </dd>
            <dt className="text-muted">Owner</dt>
            <dd>
              <OwnerAgent owner={issue.owner} name={issue.ownerName} />
            </dd>
            <dt className="text-muted">Risk tier</dt>
            <dd>{TIER_LABEL[issue.tier]}</dd>
            <dt className="text-muted">First seen</dt>
            <dd className="tabular">{shortDate(issue.firstSeenAt)}</dd>
            <dt className="text-muted">Last seen</dt>
            <dd className="tabular">{shortDate(issue.lastSeenAt)}</dd>
          </dl>

          {issue.fix ? (
            <section aria-labelledby="issue-fix" className="rounded-[10px] border border-line p-3">
              <h3 id="issue-fix" className="text-[13px] font-medium text-muted">
                Fix
              </h3>
              <p className="mt-1 text-[14px] font-medium">{issue.fix.title || "Untitled fix"}</p>
              <p className="text-[13px] text-muted">{FIX_STATUS[issue.fix.status] ?? issue.fix.status}</p>
              <div className="mt-2 flex flex-wrap gap-x-4">
                <Internal href={`${basePath}/changes/${issue.fix.id}`}>Follow this fix</Internal>
                {issue.fix.status === "awaiting_approval" ? (
                  <Internal href={`${basePath}/approvals`}>Review in approvals</Internal>
                ) : null}
                {issue.fix.prUrl ? <External href={issue.fix.prUrl}>Pull request</External> : null}
                {issue.fix.previewUrl ? <External href={issue.fix.previewUrl}>Preview</External> : null}
              </div>
            </section>
          ) : null}

          <section className="border-t border-line pt-4">
            <EvidenceBody evidence={issue.evidence} />
          </section>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-4">
            {issue.owner ? (
              <Internal href={`${basePath}/agents?agent=${issue.owner}`}>
                See {issue.owner} on the agent floor
              </Internal>
            ) : null}
            {canEdit ? (
              <div className="ml-auto">
                {status === "wont_fix" || status === "fixed" ? (
                  <Button loading={busy} onClick={() => onSetStatus(issue, "open")}>
                    Reopen
                  </Button>
                ) : (
                  <Button loading={busy} onClick={() => onSetStatus(issue, "wont_fix")}>
                    Mark as won&apos;t fix
                  </Button>
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </Drawer>
  );
}
