import Link from "next/link";
import { ArrowRight, Bot } from "lucide-react";
import { AgentGlyph } from "@/components/agent-glyph";
import { SeverityBadge, TierMark } from "@/components/issues/parts";
import type { IssueView } from "@/components/issues/meta";

/** The three open issues worth doing first: most serious, then the ones that can ship soonest. */
export function TopActions({
  actions,
  openCount,
  basePath,
}: {
  actions: IssueView[];
  openCount: number;
  basePath: string;
}) {
  return (
    <section
      aria-labelledby="top-actions"
      className="flex min-w-0 flex-col rounded-[10px] border border-line bg-surface"
    >
      <div className="border-b border-line px-5 py-4">
        <h2 id="top-actions" className="text-[16px] leading-6 font-semibold">
          Top 3 recommended actions
        </h2>
        <p className="text-[13px] text-muted">Most serious first. Green ones ship without waiting for you.</p>
      </div>
      {actions.length ? (
        <ol className="flex flex-col">
          {actions.map((issue, i) => (
            <li key={issue.id} className="border-b border-line last:border-b-0">
              <Link
                href={`${basePath}/issues?issue=${issue.id}`}
                className="group flex gap-3 px-5 py-4 outline-offset-[-2px] hover:bg-surface-2"
              >
                <span aria-hidden className="tabular w-4 shrink-0 pt-1.5 font-mono text-[12px] text-muted">
                  {i + 1}
                </span>
                <span className="grid size-8 shrink-0 place-items-center rounded-[8px] border border-line bg-surface-2">
                  {issue.owner ? (
                    <AgentGlyph name={issue.owner} size={16} />
                  ) : (
                    <Bot aria-hidden className="size-4" strokeWidth={1.75} />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="line-clamp-2 text-[14px] leading-5 font-medium group-hover:underline group-hover:underline-offset-4">
                    {issue.title}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                    <SeverityBadge severity={issue.severity} />
                    <TierMark tier={issue.tier} className="text-[12px]" />
                    <span>{issue.ownerName} owns this</span>
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-5 py-6 text-[14px] text-muted">
          Nothing is open. New issues land here after each scan, with the agent that will fix them.
        </p>
      )}
      <div className="mt-auto border-t border-line px-5 py-3">
        <Link
          href={`${basePath}/issues`}
          className="touch-target inline-flex h-8 items-center gap-1.5 rounded-[8px] text-[13px] font-medium text-accent underline-offset-4 hover:underline"
        >
          {openCount ? `See all ${openCount} open issues` : "Open the issue board"}
          <ArrowRight aria-hidden className="size-4" />
        </Link>
      </div>
    </section>
  );
}
