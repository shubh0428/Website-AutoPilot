"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { useToast } from "@/components/toast";
import { setDailyBudget } from "@/app/(app)/[org]/sites/[siteId]/settings/actions";

const usd = (n: number) => `$${n.toFixed(2)}`;

export function BudgetForm({
  siteId,
  budget,
  spentToday,
  canEdit,
}: {
  siteId: string;
  budget: number;
  spentToday: number;
  canEdit: boolean;
}) {
  const [draft, setDraft] = useState(budget.toFixed(2));
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const pct = budget > 0 ? Math.min(100, (spentToday / budget) * 100) : 100;
  const over = spentToday >= budget;
  const dirty = Number(draft) !== budget;

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-4">
        <p className="text-[13px] text-muted">Spent today (UTC)</p>
        <p className="tabular text-[24px] leading-8 font-semibold">
          {usd(spentToday)}
          <span className="text-[14px] font-normal text-muted"> of {usd(budget)}</span>
        </p>
        <div
          role="progressbar"
          aria-label="Share of today's budget spent"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(pct)}
          className="h-1.5 overflow-hidden rounded-full bg-surface-2"
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-200 ease-out",
              over ? "bg-warn" : "bg-accent",
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-[13px] text-muted">
          {over
            ? "Today's budget is used up. Non urgent work waits until tomorrow; safety work such as rollbacks keeps running."
            : "Model and tool costs from every agent run on this site."}
        </p>
      </div>

      <form
        className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface p-4"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const res = await setDailyBudget(siteId, Number(draft));
            if (!res.ok) {
              toast.show({ message: res.error, tone: "error" });
              setDraft(budget.toFixed(2));
              return;
            }
            toast.show({ message: `Daily budget set to ${usd(Number(draft))}.` });
            router.refresh();
          });
        }}
      >
        <label htmlFor="daily-budget" className="text-[13px] font-medium">
          Daily budget in US dollars
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <span
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
            >
              $
            </span>
            <input
              id="daily-budget"
              type="number"
              inputMode="decimal"
              min={0}
              max={1000}
              step={0.5}
              required
              value={draft}
              disabled={!canEdit}
              onChange={(e) => setDraft(e.target.value)}
              className="tabular h-10 w-36 rounded-[8px] border border-line bg-surface-2 pr-3 pl-7 text-[16px] focus:border-line-strong disabled:opacity-60 md:text-[14px]"
            />
          </div>
          {canEdit ? (
            <Button type="submit" variant="primary" loading={pending} disabled={!dirty}>
              Save budget
            </Button>
          ) : null}
        </div>
        <p className="text-[13px] text-muted">
          When spend reaches this, agents pause non urgent work until midnight UTC and say so on their cards.
        </p>
      </form>
    </div>
  );
}
