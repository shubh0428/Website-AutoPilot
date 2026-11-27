"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { OctagonX, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/toast";
import { setKillSwitch, undoLast24Hours } from "@/app/(app)/[org]/sites/[siteId]/settings/actions";
import { ConfirmDialog } from "./confirm-dialog";

export function KillSwitch({
  siteId,
  siteName,
  on,
  canEdit,
}: {
  siteId: string;
  siteName: string;
  on: boolean;
  canEdit: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [reason, setReason] = useState("");
  const toast = useToast();
  const router = useRouter();
  const [undoing, setUndoing] = useState(false);
  const [undoLoading, setUndoLoading] = useState(false);

  async function undo() {
    setUndoLoading(true);
    const res = await undoLast24Hours(siteId);
    setUndoLoading(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setUndoing(false);
    toast.show({
      message: res.queued
        ? `Rolling back ${res.queued} change${res.queued === 1 ? "" : "s"}, newest first. Follow it on the Agent Floor.`
        : "Nothing went live in the last 24 hours, so there is nothing to undo.",
    });
    router.refresh();
  }

  async function change(next: boolean) {
    setLoading(true);
    const res = await setKillSwitch(siteId, next, next ? reason : undefined);
    setLoading(false);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    setConfirming(false);
    setReason("");
    toast.show({
      message: next
        ? "Kill switch on. Every agent stopped and no new job can start."
        : "Kill switch off. Agents pick up from the next scheduled job.",
    });
    router.refresh();
  }

  return (
    <div
      className={cn(
        "flex flex-col gap-4 rounded-[10px] border bg-surface p-4",
        on ? "border-bad/60" : "border-line",
      )}
    >
      <div className="flex flex-wrap items-start gap-4">
        <OctagonX
          aria-hidden
          className={cn("mt-0.5 size-5 shrink-0", on ? "text-bad" : "text-muted")}
          strokeWidth={1.75}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold">
            {on ? "The kill switch is on" : "The kill switch is off"}
          </p>
          <p className="max-w-[64ch] text-[13px] text-muted">
            {on
              ? "No agent is working on this site and no job can start. Running work was cancelled when it was switched on."
              : "One press pauses every agent on this site, cancels running work and blocks new jobs until you turn it off. Nothing already live is changed."}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap items-start gap-4 pl-9">
        {canEdit ? (
          on ? (
            <Button variant="secondary" loading={loading} onClick={() => change(false)}>
              Turn kill switch off
            </Button>
          ) : (
            <Button variant="danger" onClick={() => setConfirming(true)}>
              Turn kill switch on...
            </Button>
          )
        ) : (
          <p className="text-[13px] text-muted">Only owners and admins can use the kill switch.</p>
        )}
        {canEdit ? (
          <div className="flex flex-col gap-1">
            <Button variant="secondary" onClick={() => setUndoing(true)} aria-describedby="undo-note">
              <RotateCcw aria-hidden className="size-4" />
              Undo last 24 hours...
            </Button>
            <p id="undo-note" className="text-[12px] text-muted">
              Rolls back every change that went live in the last day. Works even with the kill switch on.
            </p>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={undoing}
        onClose={() => setUndoing(false)}
        title="Undo every change from the last 24 hours?"
        body="Sentinel rolls back each change that went live in the last day, newest first, and records why in the audit log. Your own edits outside Autopilot are not touched."
        confirmLabel="Undo last 24 hours"
        loading={undoLoading}
        onConfirm={undo}
      />

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Stop every agent on this site?"
        body="Running work is cancelled and nothing new starts until you turn the kill switch off again. Changes that are already live stay live."
        confirmLabel="Turn kill switch on"
        loading={loading}
        typeToConfirm={siteName}
        onConfirm={() => change(true)}
      >
        <label className="mt-4 flex flex-col gap-1.5 text-[13px]">
          <span>Reason (optional, saved to the audit log)</span>
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            className="h-10 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] focus:border-line-strong md:text-[14px]"
          />
        </label>
      </ConfirmDialog>
    </div>
  );
}
