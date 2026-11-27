import Link from "next/link";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { AgentGlyph } from "@/components/agent-glyph";
import { TierChip } from "./tier-chip";
import type { DecidedApproval } from "./types";

const STATUS = {
  approved: { label: "Approved", icon: CheckCircle2, tone: "text-ok" },
  rejected: { label: "Rejected", icon: XCircle, tone: "text-bad" },
  expired: { label: "Expired", icon: Clock, tone: "text-muted" },
} as const;

const CHANNEL: Record<string, string> = {
  dashboard: "in the dashboard",
  email: "by email",
  whatsapp: "on WhatsApp",
};

/** The last decisions on this site, newest first, with times in the site's time zone. */
export function DecidedHistory({
  items,
  basePath,
  timeZone,
}: {
  items: DecidedApproval[];
  basePath: string;
  timeZone: string;
}) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });
  return (
    <section aria-labelledby="history-heading" className="flex flex-col gap-3">
      <h2 id="history-heading" className="text-[16px] font-semibold">
        Decided
      </h2>
      {items.length ? (
        <ol className="divide-y divide-line rounded-[10px] border border-line bg-surface">
          {items.map((d) => {
            const s = STATUS[d.status];
            const Icon = s.icon;
            return (
              <li key={d.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-[13px]">
                <span className={`inline-flex w-24 shrink-0 items-center gap-1.5 font-medium ${s.tone}`}>
                  <Icon aria-hidden className="size-4" strokeWidth={1.75} />
                  {s.label}
                </span>
                <div className="min-w-0 flex-1 basis-60">
                  <Link
                    href={`${basePath}/changes/${d.fixId}`}
                    className="font-medium text-fg underline-offset-4 hover:underline"
                  >
                    {d.title || "Untitled change"}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-muted">
                    <span className="inline-flex items-center gap-1">
                      <AgentGlyph name={d.agent} size={14} />
                      {d.agent}
                    </span>
                    {d.status !== "expired" ? <span>{CHANNEL[d.channel] ?? d.channel}</span> : null}
                  </p>
                  {d.reason ? <p className="mt-1 max-w-[72ch]">Reason: {d.reason}</p> : null}
                </div>
                <TierChip tier={d.tier} />
                {d.decidedAt ? (
                  <time
                    dateTime={d.decidedAt}
                    className="tabular w-full text-[12px] text-muted sm:w-auto sm:pt-1"
                  >
                    {fmt.format(new Date(d.decidedAt))}
                  </time>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-[13px] text-muted">
          No decisions yet. Approved and rejected changes collect here.
        </p>
      )}
    </section>
  );
}
