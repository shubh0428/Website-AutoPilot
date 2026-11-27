"use client";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { decideApproval } from "../../actions";

const UNDO_MS = 5000;

/** Approve (primary, with a 5 second Undo window before it is sent) and Reject (secondary, optional reason). */
export function Decision({
  siteId,
  approvalId,
  title,
}: {
  siteId: string;
  approvalId: string;
  title: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [queued, setQueued] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const timer = useRef<number | undefined>(undefined);
  const reasonId = useId();

  const send = (decision: "approved" | "rejected", why?: string) =>
    startTransition(async () => {
      const r = await decideApproval(siteId, approvalId, decision, why);
      setQueued(false);
      if (!r.ok) {
        toast.show({ tone: "error", message: r.error ?? "The decision could not be saved." });
        return;
      }
      if (decision === "rejected") {
        setRejectOpen(false);
        toast.show({ message: "Rejected. Strategist will remember why." });
      }
      router.refresh();
    });

  const approve = () => {
    setQueued(true);
    timer.current = window.setTimeout(() => send("approved"), UNDO_MS);
    toast.show({
      message: `Approved "${title}". Courier publishes it in 5 seconds.`,
      undo: () => {
        clearTimeout(timer.current);
        setQueued(false);
      },
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="primary"
        onClick={approve}
        loading={queued || (pending && !rejectOpen)}
        disabled={pending}
      >
        {queued || pending ? null : <Check aria-hidden className="size-4" strokeWidth={2} />}
        Approve
      </Button>
      <Dialog.Root
        open={rejectOpen}
        onOpenChange={(o) => {
          if (!pending) setRejectOpen(o);
        }}
      >
        <Dialog.Trigger asChild>
          <Button variant="secondary" disabled={queued || pending}>
            <X aria-hidden className="size-4" strokeWidth={2} />
            Reject...
          </Button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]" />
          <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-line bg-surface p-5 shadow-[var(--shadow-pop)] data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]">
            <Dialog.Title className="text-[16px] font-semibold">Reject this change?</Dialog.Title>
            <Dialog.Description className="mt-1 text-[14px] leading-6 text-muted">
              The pull request stays closed and the problem goes back on the issue board. A reason helps the
              agents do better next time.
            </Dialog.Description>
            <form
              className="mt-4 flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                send("rejected", reason);
              }}
            >
              <label htmlFor={reasonId} className="text-[13px] font-medium">
                Reason <span className="font-normal text-muted">(optional)</span>
              </label>
              <textarea
                id={reasonId}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                maxLength={500}
                className="resize-none rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] leading-6 outline-none focus-visible:border-line-strong md:text-[14px]"
              />
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Dialog.Close asChild>
                  <Button type="button" variant="ghost" disabled={pending}>
                    Cancel
                  </Button>
                </Dialog.Close>
                <Button type="submit" variant="danger" loading={pending}>
                  Reject change
                </Button>
              </div>
            </form>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
