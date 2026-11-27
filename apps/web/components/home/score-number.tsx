"use client";
import type { ScoreMeta } from "@autopilot/core";
import { NumberTicker } from "@/components/number-ticker";
import { formatScore } from "./score-format";

/** A score with a ticker; the formatter is picked here because functions cannot cross to the client. */
export function ScoreNumber({
  unit,
  value,
  className,
}: {
  unit: ScoreMeta["unit"];
  value: number;
  className?: string;
}) {
  return <NumberTicker value={value} format={(n) => formatScore(unit, n)} className={className} />;
}
