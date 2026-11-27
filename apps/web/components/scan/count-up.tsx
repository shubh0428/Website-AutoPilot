"use client";
import { useEffect, useState } from "react";
import { NumberTicker } from "@/components/number-ticker";

/** Counts a score up from 0 when the result first appears, so the change reads as new. */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => setShown(value), [value]);
  return <NumberTicker value={shown} className={className} />;
}
