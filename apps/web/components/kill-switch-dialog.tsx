"use client";
import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { OctagonX } from "lucide-react";
import { setKillSwitch } from "@/app/(app)/[org]/sites/[siteId]/actions";
import { Button } from "./ui/button";
import { useToast } from "./toast";

/** The confirm step of the kill switch: the user types the site domain before every agent stops. */
export default function KillSwitchDialog({
  open,
  onOpenChange,
  siteId,
  domain,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  siteId: string;
  domain: string;
}) {
  const [typed, setTyped] = useState("");
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const toast = useToast();
  const inputId = useId();
  const matches = typed.trim().toLowerCase() === domain.toLowerCase();

  const stop = () =>
    startTransition(async () => {
      const r = await setKillSwitch(siteId, true);
      if (!r.ok) {
        toast.show({ tone: "error", message: r.error ?? "The agents could not be stopped." });
        return;
      }
      onOpenChange(false);
      setTyped("");
      toast.show({ message: `All agents are stopped on ${domain}.` });
      router.refresh();
    });

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) setTyped("");
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-line bg-surface p-5 shadow-[var(--shadow-pop)] data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]">
          <Dialog.Title className="flex items-center gap-2 text-[16px] font-semibold">
            <OctagonX aria-hidden className="size-5 text-bad" strokeWidth={1.75} />
            Stop every agent on {domain}?
          </Dialog.Title>
          <Dialog.Description className="mt-2 text-[14px] leading-6 text-muted">
            Running jobs are cancelled, scheduled work stops and no change goes live until you turn the agents
            back on. Changes already live stay live.
          </Dialog.Description>
          <form
            className="mt-4 flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (matches) stop();
            }}
          >
            <label htmlFor={inputId} className="text-[13px] font-medium">
              Type <span className="font-mono text-fg">{domain}</span> to confirm
            </label>
            <input
              id={inputId}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="h-10 rounded-[8px] border border-line bg-surface-2 px-3 font-mono text-[16px] outline-none focus-visible:border-line-strong md:text-[14px]"
            />
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" variant="danger" loading={pending} disabled={!matches}>
                Stop all agents
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
