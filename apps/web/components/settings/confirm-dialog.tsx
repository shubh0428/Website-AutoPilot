"use client";
import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";

/**
 * Confirmation for destructive actions (DESIGN.md). With `typeToConfirm`, the confirm button stays
 * disabled until the user types that exact text (the kill switch asks for the site name).
 */
export function ConfirmDialog({
  open,
  onClose,
  title,
  body,
  confirmLabel,
  onConfirm,
  loading,
  typeToConfirm,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  typeToConfirm?: string;
  children?: React.ReactNode;
}) {
  const [typed, setTyped] = useState("");
  const blocked = typeToConfirm !== undefined && typed.trim() !== typeToConfirm;
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setTyped("");
          onClose();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-[10px] border border-line bg-surface p-5 shadow-[var(--shadow-pop)] data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]">
          <Dialog.Title className="text-[16px] font-semibold">{title}</Dialog.Title>
          <Dialog.Description asChild>
            <div className="mt-2 text-[14px] leading-6 text-muted">{body}</div>
          </Dialog.Description>
          {children}
          <form
            className="mt-4 flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!blocked) onConfirm();
            }}
          >
            {typeToConfirm !== undefined ? (
              <label className="flex flex-col gap-1.5 text-[13px]">
                <span>
                  Type <span className="font-mono text-fg">{typeToConfirm}</span> to confirm
                </span>
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-10 rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] focus:border-line-strong md:text-[14px]"
                />
              </label>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" variant="danger" loading={loading} disabled={blocked}>
                {confirmLabel}
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
