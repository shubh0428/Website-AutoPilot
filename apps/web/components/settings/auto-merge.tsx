"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Minus } from "lucide-react";
import { useToast } from "@/components/toast";
import { setAutoMerge } from "@/app/(app)/[org]/sites/[siteId]/settings/actions";
import { Switch } from "./switch";

/** Spec section 10: auto merge only when every condition holds. */
export function AutoMerge({
  siteId,
  on,
  canEdit,
  githubConnected,
  approvalMode,
}: {
  siteId: string;
  on: boolean;
  canEdit: boolean;
  githubConnected: boolean;
  approvalMode: string;
}) {
  const [value, setValue] = useState(on);
  const [prev, setPrev] = useState(on);
  if (prev !== on) {
    setPrev(on);
    setValue(on);
  }
  const toast = useToast();
  const router = useRouter();

  async function toggle(next: boolean) {
    setValue(next);
    const res = await setAutoMerge(siteId, next);
    if (!res.ok) {
      setValue(!next);
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({ message: next ? "Auto merge is on for Green changes." : "Auto merge is off." });
    router.refresh();
  }

  const conditions: { text: string; met: boolean | null }[] = [
    { text: "The change is Green tier", met: null },
    { text: "Every check on the pull request passed", met: null },
    { text: "The Judge passed it on the preview", met: null },
    { text: "Auto merge is switched on here", met: value },
    {
      text: "Your approval mode lets Green ship on its own (standard or trusted)",
      met: approvalMode !== "strict",
    },
    { text: "Your repository's branch protection allows it", met: githubConnected ? null : false },
  ];

  return (
    <div className="flex flex-col gap-4 rounded-[10px] border border-line bg-surface p-4">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium">Merge Green pull requests without waiting for me</p>
          <p className="text-[13px] text-muted">
            Agents never merge their own work. When this is on, Courier merges only when all of these hold:
          </p>
        </div>
        <Switch
          checked={value}
          disabled={!canEdit}
          label="Auto merge Green pull requests"
          onChange={toggle}
        />
      </div>
      <ul className="grid gap-1.5 text-[13px] sm:grid-cols-2">
        {conditions.map((c) => (
          <li key={c.text} className="flex items-start gap-2">
            {c.met === false ? (
              <Minus aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
            ) : (
              <Check
                aria-hidden
                className={c.met ? "mt-0.5 size-4 shrink-0 text-ok" : "mt-0.5 size-4 shrink-0 text-muted"}
              />
            )}
            <span>
              {c.text}
              {c.met === false ? <span className="text-warn"> (not yet)</span> : null}
              {c.met === null ? <span className="sr-only"> (checked on each change)</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {!githubConnected ? (
        <p className="text-[13px] text-muted">
          No repository is connected yet, so nothing can merge. The setting is kept for when GitHub is
          connected.
        </p>
      ) : null}
    </div>
  );
}
