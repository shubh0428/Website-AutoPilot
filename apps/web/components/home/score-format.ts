import type { ScoreMeta } from "@autopilot/core";

/** Shared by the server tile and the client ticker so both print the same text. */
export function formatScore(unit: ScoreMeta["unit"], n: number): string {
  switch (unit) {
    case "percent":
      return `${Math.round(n)}%`;
    case "count":
      return String(Math.round(n));
    case "ms":
      return `${(n / 1000).toFixed(1)} s`;
    case "position":
      return n.toFixed(1);
  }
}

/** Difference vs the baseline in the score's own unit, without a sign. */
export function formatDelta(unit: ScoreMeta["unit"], diff: number): string {
  const d = Math.abs(diff);
  switch (unit) {
    case "percent": {
      const pts = Math.round(d * 10) / 10;
      return `${pts} ${pts === 1 ? "pt" : "pts"}`;
    }
    case "count":
      return String(Math.round(d));
    case "ms":
      return `${(d / 1000).toFixed(1)} s`;
    case "position":
      return d.toFixed(1);
  }
}
