import { Check } from "lucide-react";
import { cn } from "@/components/ui/cn";

export const CONTENT_STATUSES = ["idea", "approved", "drafting", "review", "scheduled", "published"] as const;
export type ContentStatus = (typeof CONTENT_STATUSES)[number];

export const CONTENT_STATUS_LABEL: Record<ContentStatus, string> = {
  idea: "Idea",
  approved: "Approved",
  drafting: "Drafting",
  review: "In review",
  scheduled: "Scheduled",
  published: "Published",
};

export function isContentStatus(v: unknown): v is ContentStatus {
  return typeof v === "string" && (CONTENT_STATUSES as readonly string[]).includes(v);
}

export function StatusMark({ status, className }: { status: ContentStatus; className?: string }) {
  if (status === "published")
    return <Check aria-hidden className={cn("size-3 shrink-0 text-ok", className)} />;
  return (
    <span
      aria-hidden
      className={cn(
        "size-2 shrink-0 rounded-full",
        status === "idea" && "border border-muted",
        status === "approved" && "bg-ok",
        (status === "drafting" || status === "review") && "bg-warn",
        status === "scheduled" && "bg-fg",
        className,
      )}
    />
  );
}

export function ContentStatusPill({ status }: { status: ContentStatus }) {
  return (
    <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-line px-2 text-[12px] font-medium">
      <StatusMark status={status} />
      {CONTENT_STATUS_LABEL[status]}
    </span>
  );
}
