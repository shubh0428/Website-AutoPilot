// Queue message contract (spec section 20: jobs).
import { z } from "zod";

export const QUEUES = ["scan", "diagnose", "fix", "publish", "watch", "oracle", "report", "webhook"] as const;
export type QueueName = (typeof QUEUES)[number];

export const JOB_TYPES = [
  "demo",
  "free_scan",
  "full_scan",
  "diagnose",
  "fix",
  "publish",
  "watch",
  "oracle_panel",
  "report",
  "webhook",
  "rollback",
  "radar",
  "snapshot",
  "content",
  "architect",
  "translate",
  "ledger",
  "uptime",
  "experiment",
  "bot_logs",
  "rival_watch",
  "platform_watch",
  "herald",
  "learning",
  "pr_guard",
  "deliver",
  // Design Studio (docs/design-studio/DESIGN_STUDIO.md).
  "design_brand",
  "design_audit",
  "design_compose",
  "design_build",
  "design_curate",
  "design_structure",
] as const;
export type JobType = (typeof JOB_TYPES)[number];

export const JOB_QUEUE: Record<JobType, QueueName> = {
  demo: "scan",
  free_scan: "scan",
  full_scan: "scan",
  diagnose: "diagnose",
  fix: "fix",
  publish: "publish",
  watch: "watch",
  oracle_panel: "oracle",
  report: "report",
  webhook: "webhook",
  rollback: "publish",
  radar: "watch",
  snapshot: "watch",
  content: "fix",
  architect: "fix",
  translate: "fix",
  ledger: "diagnose",
  uptime: "watch",
  experiment: "watch",
  bot_logs: "watch",
  rival_watch: "oracle",
  platform_watch: "oracle",
  herald: "oracle",
  learning: "report",
  pr_guard: "webhook",
  deliver: "report",
  design_brand: "diagnose",
  design_audit: "diagnose",
  design_compose: "fix",
  design_build: "fix",
  design_curate: "oracle",
  design_structure: "diagnose",
};

/** Jobs that write to a client site take the per site lock (one write job per site at a time). */
export const WRITE_JOBS: ReadonlySet<JobType> = new Set<JobType>([
  "fix",
  "publish",
  "rollback",
  "watch",
  "content",
  "architect",
  "translate",
  "experiment",
]);

export const jobMessageSchema = z.object({
  site_id: z.string().uuid().nullable(),
  job_type: z.enum(JOB_TYPES),
  input: z.record(z.string(), z.unknown()).default({}),
  idempotency_key: z.string().min(1),
  requested_by: z.string().nullable().default(null),
  run_id: z.string().uuid().optional(),
});
export type JobMessage = z.infer<typeof jobMessageSchema>;
