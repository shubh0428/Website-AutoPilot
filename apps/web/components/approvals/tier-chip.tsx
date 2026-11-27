import type { Tier } from "@autopilot/core";
import { cn } from "@/components/ui/cn";
import { TIER_NAME, TIER_TONE } from "./types";

/** Tier chip: tier colour as text and outline, never a fill (DESIGN.md). */
export function TierChip({ tier, className }: { tier: Tier; className?: string }) {
  const tone = TIER_TONE[tier];
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium",
        tone.border,
        tone.text,
        className,
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {TIER_NAME[tier]}
      <span className="sr-only"> risk tier</span>
    </span>
  );
}
