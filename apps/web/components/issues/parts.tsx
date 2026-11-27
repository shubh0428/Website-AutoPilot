import type { AgentName, Severity, Tier } from "@autopilot/core";
import { Bot, ExternalLink } from "lucide-react";
import { AgentGlyph } from "@/components/agent-glyph";
import { ProofTag } from "@/components/scan/proof-tag";
import { cn } from "@/components/ui/cn";
import {
  numberLabel,
  SEVERITY_LABEL,
  STATUS_LABEL,
  TIER_SHORT,
  type IssueEvidence,
  type IssueStatus,
} from "./meta";

const SEVERITY_STYLE: Record<Severity, string> = {
  critical: "border-bad/60 text-bad",
  high: "border-bad/40 text-bad",
  medium: "border-warn/50 text-warn",
  low: "border-line-strong text-muted",
};

export function SeverityBadge({ severity, className }: { severity: Severity; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-[12px] font-medium",
        SEVERITY_STYLE[severity],
        className,
      )}
    >
      {SEVERITY_LABEL[severity]}
    </span>
  );
}

const TIER_DOT: Record<Tier, string> = { green: "bg-ok", amber: "bg-warn", red: "bg-bad" };

export function TierMark({ tier, className }: { tier: Tier; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap", className)}>
      <span aria-hidden className={cn("size-2 rounded-full", TIER_DOT[tier])} />
      {TIER_SHORT[tier]}
    </span>
  );
}

const STATUS_STYLE: Record<IssueStatus, string> = {
  open: "border-line-strong text-fg",
  fixing: "border-accent/40 text-fg",
  awaiting_approval: "border-warn/60 text-warn",
  fixed: "border-ok/50 text-ok",
  wont_fix: "border-line text-muted",
  regressed: "border-bad/60 text-bad",
};

export function StatusBadge({ status, className }: { status: IssueStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-[12px] font-medium whitespace-nowrap",
        STATUS_STYLE[status],
        className,
      )}
    >
      {STATUS_LABEL[status]}
    </span>
  );
}

export function OwnerAgent({
  owner,
  name,
  className,
}: {
  owner: AgentName | null;
  name: string;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap", className)}>
      {owner ? (
        <AgentGlyph name={owner} size={16} className="shrink-0 text-muted" />
      ) : (
        <Bot aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.75} />
      )}
      {name}
    </span>
  );
}

/** URLs, snippets and numbers behind an issue, with its VERIFIED or ESTIMATED label. */
export function EvidenceBody({
  evidence,
  maxUrls = 50,
  maxSnippets = 50,
  links = true,
}: {
  evidence: IssueEvidence;
  maxUrls?: number;
  maxSnippets?: number;
  links?: boolean;
}) {
  const { urls, snippets, numbers, screenshots } = evidence;
  const empty = !urls.length && !snippets.length && !numbers.length;
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <div className="flex items-center gap-2">
        <p className="font-medium">Evidence</p>
        <ProofTag verified={evidence.verified} className="ml-auto" />
      </div>
      {empty ? <p className="text-muted">The scan recorded no extra detail for this issue.</p> : null}
      {numbers.length ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {numbers.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{numberLabel(k)}</dt>
              <dd className="tabular font-mono text-[12px] leading-5">{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {urls.length ? (
        <ul className="flex flex-col gap-1 font-mono text-[12px]">
          {urls.slice(0, maxUrls).map((u) => (
            <li key={u} className="min-w-0 break-all">
              {links ? (
                <a
                  href={u}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="text-muted underline-offset-4 hover:text-fg hover:underline"
                >
                  {u}
                  <ExternalLink aria-hidden className="ml-1 inline size-3 align-[-1px]" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <span className="text-muted">{u}</span>
              )}
            </li>
          ))}
          {urls.length > maxUrls ? (
            <li className="font-sans text-muted">and {urls.length - maxUrls} more addresses</li>
          ) : null}
        </ul>
      ) : null}
      {snippets.slice(0, maxSnippets).map((s, i) => (
        <figure key={`${s.label}-${i}`} className="min-w-0 rounded-[8px] bg-surface-2 p-2">
          {s.label ? <figcaption className="text-[12px] break-words text-muted">{s.label}</figcaption> : null}
          <blockquote className="mt-0.5 line-clamp-6 font-mono text-[12px] break-words whitespace-pre-wrap">
            {s.text}
          </blockquote>
        </figure>
      ))}
      {snippets.length > maxSnippets ? (
        <p className="text-muted">and {snippets.length - maxSnippets} more snippets</p>
      ) : null}
      {screenshots ? (
        <p className="text-muted">
          {screenshots} {screenshots === 1 ? "screenshot" : "screenshots"} saved with this finding.
        </p>
      ) : null}
    </div>
  );
}
