"use client";
import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button, type ButtonVariant } from "@/components/ui/button";

/** Centred confirm dialog. Focus is trapped and returns to the opener; Esc cancels. */
export function DecisionDialog({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel,
  confirmVariant,
  withReason = false,
  children,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: (reason: string | null) => void;
  title: string;
  description: string;
  confirmLabel: string;
  confirmVariant: ButtonVariant;
  withReason?: boolean;
  children?: React.ReactNode;
}) {
  const [reason, setReason] = useState("");
  // Opened from a keyboard shortcut there is no Radix trigger, so remember what had focus and return to it.
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) onCancel();
        setReason("");
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]" />
        <Dialog.Content
          onOpenAutoFocus={() => {
            opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[85dvh] w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[10px] border border-line bg-surface p-5 shadow-[var(--shadow-pop)] data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]"
        >
          <div>
            <Dialog.Title className="text-[16px] font-semibold">{title}</Dialog.Title>
            <Dialog.Description className="mt-1 text-[13px] text-muted">{description}</Dialog.Description>
          </div>
          {children}
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              onConfirm(reason.trim() || null);
              setReason("");
            }}
          >
            {withReason ? (
              <label className="flex flex-col gap-1.5 text-[13px] font-medium">
                Reason (optional)
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="For example: keep the old wording, our clients search for it."
                  className="rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] font-normal placeholder:text-muted focus:border-line-strong md:text-[14px]"
                />
                <span className="font-normal text-muted">Strategist remembers this for future fixes.</span>
              </label>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" variant={confirmVariant}>
                {confirmLabel}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
