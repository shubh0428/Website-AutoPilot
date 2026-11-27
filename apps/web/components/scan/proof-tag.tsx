import { cn } from "@/components/ui/cn";

/** The VERIFIED or ESTIMATED label every client facing claim carries (AGENTS.md rule 8). */
export function ProofTag({ verified, className }: { verified: boolean; className?: string }) {
  return (
    <span
      title={
        verified ? "Seen directly on your site" : "Worked out from what we could see, not measured directly"
      }
      className={cn(
        "inline-flex h-6 shrink-0 items-center rounded-full border px-2 font-mono text-[12px] font-medium",
        verified ? "border-ok/50 text-ok" : "border-warn/50 text-warn",
        className,
      )}
    >
      {verified ? "VERIFIED" : "ESTIMATED"}
    </span>
  );
}
