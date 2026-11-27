// P7 handlers for the triggers slice (spec section 14 triggers and capability C05, C11).
// Webhooks land in apps/web/app/api/webhooks/* and queue these jobs.
import type { JobType } from "@autopilot/core";
import type { JobHandler } from "../runtime/context";
import { botLogsGraph } from "./triggers/bot-logs";
import { webhookGraph } from "./triggers/deploy";
import { platformWatchGraph } from "./triggers/platform";
import { prGuardGraph } from "./triggers/pr-guard";
import { reportGraph } from "./triggers/report";
import { rivalWatchGraph } from "./triggers/rival";
import { uptimeGraph } from "./triggers/uptime";

export const triggersHandlers: Partial<Record<JobType, JobHandler>> = {
  webhook: webhookGraph, // T05 after a client deploy (T01)
  pr_guard: prGuardGraph, // T02, C11
  uptime: uptimeGraph, // T13, and T08 with {lab:true}
  rival_watch: rivalWatchGraph, // T10
  platform_watch: platformWatchGraph, // T11
  report: reportGraph, // T14
  bot_logs: botLogsGraph, // C05
};
