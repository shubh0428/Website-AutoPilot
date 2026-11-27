// P7 handlers for the builders slice: Architect pages (C02, R007, T03), Polyglot translation sync (C15) and
// title experiments (C16). Fixers for R001, R003 external links (C12), R008 (C03), R010 and R028 live in
// packages/agents/src/build and run through the fix graph.
import type { JobType } from "@autopilot/core";
import type { JobHandler } from "../runtime/context";
import { architectJob } from "./builders/architect";
import { experimentJob } from "./builders/experiment";
import { translateJob } from "./builders/translate";

export const buildersHandlers: Partial<Record<JobType, JobHandler>> = {
  architect: architectJob,
  translate: translateJob,
  experiment: experimentJob,
};
