"use client";
import { useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { startJob } from "@/app/(app)/[org]/sites/[siteId]/actions";

/** Queues the report job. Delivery channels are off until keys exist, so the report lands on this page. */
export function SendReport({ siteId, disabledReason }: { siteId: string; disabledReason?: string }) {
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="primary"
        loading={loading}
        disabled={Boolean(disabledReason)}
        aria-describedby="send-note"
        onClick={async () => {
          const started = Date.now();
          setLoading(true);
          const res = await startJob(siteId, "report");
          // Keep the spinner up long enough to read (DESIGN.md: at least 400 ms).
          const wait = Promise.withResolvers<void>();
          setTimeout(wait.resolve, Math.max(0, 400 - (Date.now() - started)));
          await wait.promise;
          setLoading(false);
          toast.show(
            res.ok
              ? { message: "Report queued. It will appear in this list when it is ready." }
              : { message: res.error ?? "The report could not be queued.", tone: "error" },
          );
        }}
      >
        <Send aria-hidden className="size-4" />
        Send now
      </Button>
      <p id="send-note" className="max-w-[40ch] text-[13px] text-muted">
        {disabledReason ??
          "Email and WhatsApp delivery are switched off until those keys are connected, so the report is saved here on the dashboard."}
      </p>
    </div>
  );
}
