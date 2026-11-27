"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Actor and action filters for the audit log. State lives in the URL; changing a filter resets the page. */
export function AuditFilters({
  actors,
  actions,
}: {
  actors: { value: string; label: string }[];
  actions: { value: string; label: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  function set(name: "actor" | "action", value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(name, value);
    else next.delete(name);
    next.delete("page");
    const qs = next.toString();
    router.replace(`${qs ? `${pathname}?${qs}` : pathname}#audit`, { scroll: false });
  }

  const select =
    "touch-target h-9 w-full rounded-[8px] border border-line bg-surface-2 px-2 text-[16px] sm:w-56 md:text-[14px]";

  return (
    <div className="flex flex-wrap gap-3">
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">Who</span>
        <select
          value={params.get("actor") ?? ""}
          onChange={(e) => set("actor", e.target.value)}
          className={select}
        >
          <option value="">Everyone</option>
          {actors.map((a) => (
            <option key={a.value} value={a.value}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-[13px]">
        <span className="text-muted">What</span>
        <select
          value={params.get("action") ?? ""}
          onChange={(e) => set("action", e.target.value)}
          className={select}
        >
          <option value="">Every action</option>
          {actions.map((a) => (
            <option key={a.value} value={a.value}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
