"use client";
import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Button } from "@/components/ui/button";
import { NOT_QUITE_REASONS } from "./types";

/**
 * "Not quite": a short form asking what is off. The answers go to the design team as feedback and a
 * new set is built from them. Focus is trapped and returns to the button that opened it.
 */
export function NotQuiteDialog({
  open,
  optionTitle,
  pageName,
  saving,
  onCancel,
  onSend,
}: {
  open: boolean;
  optionTitle: string;
  pageName: string;
  saving: boolean;
  onCancel: () => void;
  onSend: (reasons: string[], note: string) => void;
}) {
  const [reasons, setReasons] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const opener = useRef<HTMLElement | null>(null);

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          setReasons([]);
          setNote("");
        }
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
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[85dvh] w-[min(460px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[10px] border border-line bg-surface p-5 shadow-[var(--shadow-pop)] data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]"
        >
          <div>
            <Dialog.Title className="text-[16px] font-semibold">What is off about it?</Dialog.Title>
            <Dialog.Description className="mt-1 text-[13px] text-muted">
              The {optionTitle} version of your {pageName.toLowerCase()} page. Tick anything that is wrong and
              we will build a new set.
            </Dialog.Description>
          </div>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              onSend(reasons, note);
            }}
          >
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[13px] font-medium">What is off</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {NOT_QUITE_REASONS.map((reason) => (
                  <label
                    key={reason.id}
                    className="touch-target flex items-center gap-2 rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[13px]"
                  >
                    <input
                      type="checkbox"
                      className="size-4 accent-[var(--accent)]"
                      checked={reasons.includes(reason.id)}
                      onChange={(e) =>
                        setReasons((prev) =>
                          e.target.checked ? [...prev, reason.id] : prev.filter((r) => r !== reason.id),
                        )
                      }
                    />
                    {reason.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1.5 text-[13px] font-medium">
              Anything else (optional)
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="For example: the pictures are too dark and the phone number is hard to find."
                className="rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] font-normal placeholder:text-muted focus:border-line-strong md:text-[14px]"
              />
            </label>
            <div className="flex flex-wrap justify-end gap-2">
              <Dialog.Close asChild>
                <Button type="button" variant="ghost">
                  Cancel
                </Button>
              </Dialog.Close>
              <Button type="submit" variant="primary" loading={saving}>
                Send and ask for a new set
              </Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
