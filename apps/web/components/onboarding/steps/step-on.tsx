import Link from "next/link";
import { ArrowLeft, ArrowRight, CalendarClock, FileText, MessagesSquare, Stethoscope } from "lucide-react";
import { ActionButton } from "../action-button";
import type { StepProps } from "./types";

const SCHEDULE = [
  {
    icon: Stethoscope,
    when: "Every day",
    what: "Health checks on your live pages, rankings by Radar, competitor checks by Rival, and an uptime check every 5 minutes.",
  },
  {
    icon: MessagesSquare,
    when: "Every Monday morning",
    what: "AI answer panel: Oracle asks the assistants your buyers' questions and tracks who gets named.",
  },
  {
    icon: FileText,
    when: "Every Monday",
    what: "Weekly report to your approver: what changed, what moved and what waits for a yes.",
  },
  {
    icon: CalendarClock,
    when: "Any time",
    what: "Triggers: a deploy, a new page or a fact change wakes the right agent straight away.",
  },
];

export function StepOn({ org, siteId, base, canEdit, ctx }: StepProps) {
  const on = ctx.site.autopilot_enabled;
  const floor = `/${org}/sites/${siteId}/agents`;
  return (
    <>
      <section
        aria-labelledby="on-h"
        className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4 md:p-6"
        data-autopilot={on ? "on" : "off"}
      >
        <h2 id="on-h" className="text-[20px] leading-7 font-semibold">
          {on ? "Autopilot is on" : "Ready when you are"}
        </h2>
        <p className="max-w-[64ch] text-[14px] text-muted">
          {on
            ? `The agents now work on ${ctx.site.domain} on their own, within your approval mode and daily budget. The kill switch in the top bar stops everything at once, and Undo last 24 hours rolls changes back.`
            : `Turning autopilot on starts the schedule below for ${ctx.site.domain}. Nothing goes live without passing the Judge, and in month one every change waits for your click.`}
        </p>
        {ctx.site.kill_switch ? (
          <p role="alert" className="text-[14px] text-warn">
            The kill switch is on for this site, so agents stay paused until you turn it off in Settings.
          </p>
        ) : null}
        <div>
          {on ? (
            <Link
              href={floor}
              className="touch-target inline-flex h-11 items-center gap-2 rounded-[8px] bg-accent px-4 text-[14px] font-medium text-accent-ink hover:brightness-110 md:h-9"
            >
              Open the Agent Floor
              <ArrowRight aria-hidden className="size-4" strokeWidth={1.75} />
            </Link>
          ) : (
            <ActionButton
              action="turnAutopilotOn"
              org={org}
              siteId={siteId}
              label="Turn autopilot on"
              variant="primary"
              disabled={!canEdit}
              className="h-11 md:h-9"
            />
          )}
        </div>
      </section>

      <section aria-labelledby="schedule-h" className="flex flex-col gap-3">
        <h2 id="schedule-h" className="text-[16px] font-semibold">
          The schedule
        </h2>
        <ul className="grid gap-3 md:grid-cols-2">
          {SCHEDULE.map((s) => (
            <li key={s.when} className="flex gap-3 rounded-[10px] border border-line bg-surface p-4">
              <s.icon aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" strokeWidth={1.75} />
              <div>
                <p className="text-[14px] font-semibold">{s.when}</p>
                <p className="text-[13px] text-muted">{s.what}</p>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-[13px] text-muted">
          The Monday report goes out in your site&apos;s time zone, {ctx.site.timezone}.
        </p>
      </section>

      <div className="border-t border-line pt-5">
        <Link
          href={`${base}/7`}
          className="touch-target inline-flex h-9 items-center gap-1.5 rounded-[8px] px-2 text-[14px] text-muted hover:text-fg"
        >
          <ArrowLeft aria-hidden className="size-4" strokeWidth={1.75} />
          Back
        </Link>
      </div>
    </>
  );
}
