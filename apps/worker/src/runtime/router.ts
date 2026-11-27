import type { JobType } from "@autopilot/core";
import type { JobHandler } from "./context";
import { demoGraph } from "../graphs/demo";
import { freeScanGraph } from "../graphs/free-scan";
import { fullScanGraph } from "../graphs/full-scan";

const handlers: Partial<Record<JobType, JobHandler>> = {
  demo: demoGraph,
  free_scan: freeScanGraph,
  full_scan: fullScanGraph,
};

export function registerHandler(type: JobType, handler: JobHandler) {
  handlers[type] = handler;
}

export function handlerFor(type: JobType): JobHandler | undefined {
  return handlers[type];
}

/** Jobs that keep running when the daily budget is spent (safety work). */
export const URGENT_JOBS: ReadonlySet<JobType> = new Set<JobType>([
  "rollback",
  "watch",
  "webhook",
  "publish",
]);
