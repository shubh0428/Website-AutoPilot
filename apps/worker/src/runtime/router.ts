import type { JobType } from "@autopilot/core";
import type { JobHandler } from "./context";
import { demoGraph } from "../graphs/demo";
import { freeScanGraph } from "../graphs/free-scan";
import { fullScanGraph } from "../graphs/full-scan";
import { fixGraph } from "../graphs/fix";
import { publishGraph, rollbackGraph, watchGraph } from "../graphs/ship";
import { radarGraph } from "../graphs/radar";
import { snapshotGraph } from "../graphs/snapshot";
import { oracleGraph } from "../graphs/oracle";
import { contentGraph } from "../graphs/content";
import { deliverGraph } from "../graphs/deliver";
import { triggersHandlers } from "../graphs/p7-triggers";
import { buildersHandlers } from "../graphs/p7-builders";
import { growthHandlers } from "../graphs/p7-growth";
import { museGraph } from "../graphs/design/muse";
import { curatorGraph } from "../graphs/design/curator";
import { wayfinderGraph } from "../graphs/design/wayfinder";
import { composeGraph } from "../graphs/design/compose-graph";
import { builderGraph } from "../graphs/design/builder";
import { structureGraph } from "../graphs/design/structure";

const handlers: Partial<Record<JobType, JobHandler>> = {
  demo: demoGraph,
  free_scan: freeScanGraph,
  full_scan: fullScanGraph,
  fix: fixGraph,
  publish: publishGraph,
  watch: watchGraph,
  rollback: rollbackGraph,
  radar: radarGraph,
  snapshot: snapshotGraph,
  oracle_panel: oracleGraph,
  content: contentGraph,
  deliver: deliverGraph,
  design_brand: museGraph,
  design_curate: curatorGraph,
  design_structure: structureGraph,
  design_audit: wayfinderGraph,
  design_compose: composeGraph,
  design_build: builderGraph,
  ...triggersHandlers,
  ...buildersHandlers,
  ...growthHandlers,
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
