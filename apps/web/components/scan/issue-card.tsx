import type { ScanIssue, Severity } from "@autopilot/core";
import { cn } from "@/components/ui/cn";
import { ProofTag } from "./proof-tag";

const SEVERITY: Record<Severity, { label: string; className: string }> = {
  critical: { label: "Critical", className: "border-bad/60 text-bad" },
  high: { label: "High", className: "border-bad/40 text-bad" },
  medium: { label: "Medium", className: "border-warn/50 text-warn" },
  low: { label: "Low", className: "border-line-strong text-muted" },
};
const MAX_URLS = 5;

/** "rawWords" or "raw_words" to "Raw words". */
function numberLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One finding in plain words with its evidence. */
export function IssueCard({ issue }: { issue: ScanIssue }) {
  const sev = SEVERITY[issue.severity];
  const { urls, snippets = [], numbers = {} } = issue.evidence;
  const numberEntries = Object.entries(numbers);
  return (
    <article
      data-issue={issue.ruleId}
      className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cn(
            "inline-flex h-6 items-center rounded-full border px-2 text-[12px] font-medium",
            sev.className,
          )}
        >
          {sev.label}
        </span>
        <span className="text-[12px] text-muted">{issue.name}</span>
        <ProofTag verified={issue.evidence.verified} className="ml-auto" />
      </div>
      <div>
        <h3 className="text-[16px] leading-6 font-semibold">{issue.titlePlain}</h3>
        <p className="mt-1 text-[14px] text-muted">{issue.costPlain}</p>
      </div>
      {urls.length || snippets.length || numberEntries.length ? (
        <div className="flex flex-col gap-2 border-t border-line pt-3 text-[13px]">
          <p className="font-medium">Evidence</p>
          {urls.length ? (
            <ul className="flex flex-col gap-0.5 font-mono text-[12px] text-muted">
              {urls.slice(0, MAX_URLS).map((u) => (
                <li key={u} className="break-all">
                  {u}
                </li>
              ))}
              {urls.length > MAX_URLS ? <li>and {urls.length - MAX_URLS} more pages</li> : null}
            </ul>
          ) : null}
          {snippets.map((s, i) => (
            <figure key={`${s.label}-${i}`} className="rounded-[8px] bg-surface-2 p-2">
              <figcaption className="text-[12px] text-muted">{s.label}</figcaption>
              <blockquote className="mt-0.5 line-clamp-4 font-mono text-[12px] break-words whitespace-pre-wrap">
                {s.text}
              </blockquote>
            </figure>
          ))}
          {numberEntries.length ? (
            <dl className="flex flex-wrap gap-x-4 gap-y-1">
              {numberEntries.map(([k, v]) => (
                <div key={k} className="flex gap-1.5">
                  <dt className="text-muted">{numberLabel(k)}</dt>
                  <dd className="tabular font-mono">{v.toLocaleString("en")}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
