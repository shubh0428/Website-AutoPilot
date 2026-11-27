"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/toast";
import { setApprovalMode } from "@/app/(app)/[org]/sites/[siteId]/settings/actions";

type Mode = "strict" | "standard" | "trusted";

/** DECISIONS D09. Red always waits for a person, whatever the mode. */
const MODES: { id: Mode; title: string; plain: string; ships: string }[] = [
  {
    id: "strict",
    title: "Strict",
    plain: "Every change waits for a person, Green included. New sites start here for the first month.",
    ships: "Nothing ships on its own",
  },
  {
    id: "standard",
    title: "Standard",
    plain:
      "Green changes such as alt text, titles, schema and sitemaps go live on their own once the Judge passes them. Amber and Red wait for you.",
    ships: "Green ships on its own",
  },
  {
    id: "trusted",
    title: "Trusted",
    plain:
      "Green and Amber changes go live on their own once the Judge passes them, including new pages and rewrites. Red always waits for a person.",
    ships: "Green and Amber ship on their own",
  },
];

export function ApprovalModePicker({
  siteId,
  mode,
  canEdit,
}: {
  siteId: string;
  mode: Mode;
  canEdit: boolean;
}) {
  const [value, setValue] = useState<Mode>(mode);
  const [prev, setPrev] = useState(mode);
  if (prev !== mode) {
    setPrev(mode);
    setValue(mode);
  }
  const toast = useToast();
  const router = useRouter();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  async function choose(next: Mode) {
    if (!canEdit || next === value) return;
    const before = value;
    setValue(next);
    const res = await setApprovalMode(siteId, next);
    if (!res.ok) {
      setValue(before);
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({
      message: `Approval mode is now ${next}.`,
      undo: async () => {
        setValue(before);
        const back = await setApprovalMode(siteId, before);
        if (!back.ok) toast.show({ message: back.error, tone: "error" });
        router.refresh();
      },
    });
    router.refresh();
  }

  return (
    <div
      role="radiogroup"
      aria-label="Approval mode"
      className="grid gap-3 md:grid-cols-3"
      onKeyDown={(e) => {
        const i = MODES.findIndex((m) => m.id === value);
        const step =
          e.key === "ArrowRight" || e.key === "ArrowDown"
            ? 1
            : e.key === "ArrowLeft" || e.key === "ArrowUp"
              ? -1
              : 0;
        if (!step) return;
        e.preventDefault();
        const j = (i + step + MODES.length) % MODES.length;
        refs.current[j]?.focus();
        void choose(MODES[j]!.id);
      }}
    >
      {MODES.map((m, i) => {
        const on = value === m.id;
        return (
          <button
            key={m.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={!canEdit && !on}
            onClick={() => choose(m.id)}
            className={cn(
              "flex flex-col gap-2 rounded-[10px] border p-4 text-left transition-colors duration-150",
              on ? "border-accent bg-surface-2" : "border-line bg-surface hover:border-line-strong",
              !canEdit && "cursor-default",
              "disabled:opacity-70",
            )}
          >
            <span className="flex items-center gap-2">
              <span
                aria-hidden
                className={cn(
                  "grid size-4 place-items-center rounded-full border",
                  on ? "border-accent" : "border-line-strong",
                )}
              >
                {on ? <span className="size-2 rounded-full bg-accent" /> : null}
              </span>
              <span className="text-[14px] font-semibold">{m.title}</span>
              {m.id === "strict" ? <span className="text-[12px] text-muted">Default</span> : null}
            </span>
            <span className="text-[13px] leading-5 text-muted">{m.plain}</span>
            <span className="mt-auto text-[12px] font-medium">{m.ships}. Red always waits.</span>
          </button>
        );
      })}
    </div>
  );
}
