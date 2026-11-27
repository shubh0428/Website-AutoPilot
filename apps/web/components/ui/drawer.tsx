"use client";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "./cn";

/** Right side drawer: focus trapped, Esc closes, focus returns to the opener (DESIGN.md). */
export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  width = "max-w-[480px]",
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  width?: string;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]" />
        <Dialog.Content
          className={cn(
            "fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-line bg-surface shadow-[var(--shadow-pop)]",
            "data-[state=open]:animate-[slide-in_220ms_var(--ease-out)]",
            width,
          )}
        >
          <div className="flex items-start gap-3 border-b border-line p-4">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-[16px] font-semibold">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="text-[13px] text-muted">{description}</Dialog.Description>
              ) : null}
            </div>
            <Dialog.Close
              className="touch-target grid size-8 place-items-center rounded-[8px] text-muted hover:bg-surface-2 hover:text-fg"
              aria-label="Close"
            >
              <X aria-hidden className="size-4" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
