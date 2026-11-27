"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { ASSISTANT_LABEL, ASSISTANTS, INTENT_LABEL, INTENTS, type Assistant } from "./labels";

const SELECT =
  "h-9 rounded-[8px] border border-line bg-surface-2 px-2.5 text-[16px] text-fg hover:border-line-strong md:text-[14px] touch-target";

/** Assistant and intent filters, kept in the query string. */
export function AnswerFilters({ asked }: { asked: Assistant[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    const qs = next.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  return (
    <div className="flex flex-wrap items-end gap-3" aria-busy={pending || undefined}>
      <label className="flex flex-col gap-1 text-[12px] text-muted">
        Assistant
        <select
          className={SELECT}
          value={params.get("assistant") ?? ""}
          onChange={(e) => set("assistant", e.target.value)}
        >
          <option value="">All assistants</option>
          {ASSISTANTS.map((a) => (
            <option key={a} value={a}>
              {ASSISTANT_LABEL[a]}
              {asked.includes(a) ? "" : " (not asked yet)"}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[12px] text-muted">
        Question type
        <select
          className={SELECT}
          value={params.get("intent") ?? ""}
          onChange={(e) => set("intent", e.target.value)}
        >
          <option value="">All types</option>
          {INTENTS.map((i) => (
            <option key={i} value={i}>
              {INTENT_LABEL[i]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
