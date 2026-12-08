"use client";
import { MOTION_OPTIONS, type MotionChoice } from "@autopilot/core";
import { cn } from "@/components/ui/cn";

/**
 * How this band moves, picked by sight. Every tile runs the real movement in CSS rather than playing
 * a recording of it, so what the client sees here is what the page does. There is no text field for
 * movement anywhere in this flow: nobody can describe a stagger in words, and everybody knows one
 * when they see it.
 *
 * The tiles come from MOTION_OPTIONS, so a new option needs no change here.
 */

/** The loops, written once. They only run for somebody who has not asked for less movement. */
const MOTION_CSS = `
.bf-stage { position: relative; overflow: hidden; }
.bf-stage > * { will-change: transform, opacity; }
@media (prefers-reduced-motion: no-preference) {
  [data-motion="fade_up"] .bf-a { animation: bf-fade-up 2.4s ease-out infinite; }
  [data-motion="staggered_reveal"] .bf-a { animation: bf-fade-up 2.4s ease-out infinite; }
  [data-motion="staggered_reveal"] .bf-b { animation: bf-fade-up 2.4s ease-out infinite; animation-delay: .18s; }
  [data-motion="staggered_reveal"] .bf-c { animation: bf-fade-up 2.4s ease-out infinite; animation-delay: .36s; }
  [data-motion="parallax_background"] .bf-a { animation: bf-drift-back 4s ease-in-out infinite alternate; }
  [data-motion="parallax_background"] .bf-b { animation: bf-drift-front 4s ease-in-out infinite alternate; }
  [data-motion="pin_and_scrub"] .bf-a { animation: bf-scrub 3.6s steps(3, end) infinite; }
  [data-motion="mask_wipe"] .bf-a { animation: bf-wipe 2.8s ease-in-out infinite; }
  [data-motion="count_up"] .bf-a { animation: bf-count 2.8s steps(24, end) infinite; }
  [data-motion="marquee"] .bf-a { animation: bf-marquee 4s linear infinite; }
}
@keyframes bf-fade-up {
  0%, 10% { opacity: 0; transform: translateY(10px); }
  40%, 85% { opacity: 1; transform: translateY(0); }
  100% { opacity: 0; transform: translateY(10px); }
}
@keyframes bf-drift-back { from { transform: translateY(-8%); } to { transform: translateY(8%); } }
@keyframes bf-drift-front { from { transform: translateY(4%); } to { transform: translateY(-4%); } }
@keyframes bf-scrub { from { transform: translateX(0); } to { transform: translateX(-66.6%); } }
@keyframes bf-wipe {
  0%, 10% { clip-path: inset(0 100% 0 0); }
  55%, 90% { clip-path: inset(0 0 0 0); }
  100% { clip-path: inset(0 100% 0 0); }
}
@keyframes bf-count { from { --bf-n: 0; } to { --bf-n: 96; } }
@keyframes bf-marquee { from { transform: translateX(0); } to { transform: translateX(-50%); } }
@property --bf-n { syntax: "<integer>"; initial-value: 0; inherits: false; }
.bf-counter::after { counter-reset: bf var(--bf-n); content: counter(bf); }
`;

const BAR = "rounded-[3px] bg-fg/25";

/** One small stage per option, built from plain blocks so nothing here pretends to be a screenshot. */
function Stage({ id }: { id: MotionChoice }) {
  if (id === "none")
    return (
      <div className="bf-stage flex h-16 flex-col justify-center gap-1.5 px-3">
        <div className={cn(BAR, "h-1.5 w-2/3")} />
        <div className={cn(BAR, "h-1.5 w-1/2")} />
      </div>
    );
  if (id === "fade_up")
    return (
      <div className="bf-stage flex h-16 flex-col justify-center gap-1.5 px-3">
        <div className={cn(BAR, "bf-a h-1.5 w-2/3")} />
        <div className={cn(BAR, "bf-a h-1.5 w-1/2")} />
      </div>
    );
  if (id === "staggered_reveal")
    return (
      <div className="bf-stage flex h-16 items-center gap-1.5 px-3">
        <div className={cn(BAR, "bf-a h-9 flex-1")} />
        <div className={cn(BAR, "bf-b h-9 flex-1")} />
        <div className={cn(BAR, "bf-c h-9 flex-1")} />
      </div>
    );
  if (id === "parallax_background")
    return (
      <div className="bf-stage h-16">
        <div className={cn("bf-a absolute inset-0 bg-fg/15")} />
        <div className="bf-b absolute inset-0 flex flex-col justify-center gap-1.5 px-3">
          <div className={cn(BAR, "h-1.5 w-1/2")} />
          <div className={cn(BAR, "h-1.5 w-1/3")} />
        </div>
      </div>
    );
  if (id === "pin_and_scrub")
    return (
      <div className="bf-stage h-16 px-3 py-4">
        <div className="bf-a flex h-8 w-[300%] gap-2">
          <div className={cn(BAR, "h-full flex-1")} />
          <div className={cn(BAR, "h-full flex-1")} />
          <div className={cn(BAR, "h-full flex-1")} />
        </div>
      </div>
    );
  if (id === "mask_wipe")
    return (
      <div className="bf-stage h-16 p-3">
        <div className={cn("bf-a h-full w-full rounded-[4px] bg-fg/25")} />
      </div>
    );
  if (id === "count_up")
    return (
      <div className="bf-stage flex h-16 items-center justify-center">
        <span className="bf-a bf-counter text-[22px] font-semibold tabular-nums" aria-hidden />
      </div>
    );
  return (
    <div className="bf-stage flex h-16 items-center">
      <div className="bf-a flex w-[200%] gap-2 px-3">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className={cn(BAR, "h-5 w-12 shrink-0")} />
        ))}
      </div>
    </div>
  );
}

export function BriefMotion({
  value,
  onChange,
  canEdit,
  hasMotionToday,
  prefilled,
}: {
  value: MotionChoice | null;
  onChange: (next: MotionChoice) => void;
  canEdit: boolean;
  hasMotionToday: boolean;
  prefilled: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <style>{MOTION_CSS}</style>
      <div className="flex flex-wrap items-baseline gap-2">
        <h4 className="text-[14px] font-semibold">How this part moves</h4>
        {prefilled ? (
          <span className="rounded-[5px] border border-line bg-surface-2 px-1.5 py-0.5 text-[11px] text-muted">
            Filled in by us
          </span>
        ) : null}
      </div>
      <p className="text-[13px] text-muted">
        {hasMotionToday
          ? "Something in this part already moves today. Pick what it should do instead."
          : "Nothing in this part moves today. Pick one, or leave it still."}
      </p>

      <div
        role="radiogroup"
        aria-label="How this part moves"
        className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4"
      >
        {MOTION_OPTIONS.map((option) => {
          const selected = value === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={!canEdit}
              onClick={() => onChange(option.id)}
              className={cn(
                "touch-target flex flex-col gap-2 rounded-[10px] border p-2 text-left disabled:cursor-not-allowed disabled:opacity-60",
                selected ? "border-accent bg-surface-2" : "border-line bg-surface hover:border-line-strong",
              )}
            >
              <span
                data-motion={option.id}
                className="block overflow-hidden rounded-[6px] border border-line bg-surface-2"
              >
                <Stage id={option.id} />
              </span>
              <span className="text-[13px] font-medium">{option.name}</span>
              <span className="text-[12px] leading-4 text-muted">{option.note}</span>
              <span className="text-[11px] leading-4 text-muted">
                {option.needsScrollDriven
                  ? `Needs scroll driven movement. Older Safari: ${option.safariFallback}`
                  : "Works the same on every browser."}
              </span>
              <span className="text-[11px] text-muted">
                {option.speedCostMs === 0
                  ? "No effect on the speed check."
                  : `About ${option.speedCostMs} ms on the speed check.`}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
