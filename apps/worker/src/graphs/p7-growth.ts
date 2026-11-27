// P7 handlers for the growth slice. Each slice owns this file and registers its job types here.
import type { JobType } from "@autopilot/core";
import type { JobHandler } from "../runtime/context";
import { heraldJob } from "./growth/herald";
import { learningJob } from "./growth/learning";
import { ledgerJob } from "./growth/ledger";

export const growthHandlers: Partial<Record<JobType, JobHandler>> = {
  ledger: ledgerJob,
  herald: heraldJob,
  learning: learningJob,
};
