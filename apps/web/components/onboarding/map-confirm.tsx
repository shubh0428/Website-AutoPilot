"use client";
import { useOptimistic, useTransition } from "react";
import { X } from "lucide-react";
import {
  addCompetitor,
  addFact,
  removeCompetitor,
  saveApprover,
  saveBrandKit,
  setFactConfirmed,
  type ActionResult,
} from "@/app/(app)/onboarding/[org]/[siteId]/actions";
import { factLabel, factText } from "@/components/facts/fact-format";
import { Switch } from "@/components/settings/switch";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";

const INPUT =
  "h-11 w-full rounded-[8px] border border-line bg-surface-2 px-3 text-[16px] placeholder:text-muted focus:border-line-strong md:h-9 md:text-[14px]";

interface Ids {
  org: string;
  siteId: string;
  canEdit: boolean;
}

function useAction() {
  const [pending, start] = useTransition();
  const toast = useToast();
  const run = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) {
        toast.show({ message: res.error, tone: "error" });
        return;
      }
      if (res.message) toast.show({ message: res.message });
      after?.();
    });
  return { pending, run };
}

export interface FactItem {
  id: string;
  key: string;
  value: unknown;
  sourceUrl: string | null;
  confirmed: boolean;
}

export function FactsConfirm({ org, siteId, canEdit, facts }: Ids & { facts: FactItem[] }) {
  const toast = useToast();
  const [, start] = useTransition();
  const [shown, setShown] = useOptimistic(facts, (list, p: { id: string; confirmed: boolean }) =>
    list.map((f) => (f.id === p.id ? { ...f, confirmed: p.confirmed } : f)),
  );
  const add = useAction();

  return (
    <div className="flex flex-col gap-3">
      {shown.length ? (
        <ul className="flex flex-col divide-y divide-line rounded-[10px] border border-line bg-surface">
          {shown.map((f) => (
            <li key={f.id} data-fact={f.key} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[13px] text-muted">{factLabel(f.key)}</p>
                <p className="truncate text-[14px] font-medium">{factText(f.value)}</p>
              </div>
              <span className={cn("text-[13px]", f.confirmed ? "text-ok" : "text-muted")}>
                {f.confirmed ? "Confirmed" : "Not confirmed"}
              </span>
              <Switch
                checked={f.confirmed}
                disabled={!canEdit}
                label={`Confirm ${factLabel(f.key)}`}
                onChange={(next) =>
                  start(async () => {
                    setShown({ id: f.id, confirmed: next });
                    const res = await setFactConfirmed(org, siteId, f.id, next);
                    if (!res.ok) toast.show({ message: res.error, tone: "error" });
                  })
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="grid gap-2 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          add.run(
            () =>
              addFact(org, siteId, {
                label: String(data.get("label") ?? ""),
                value: String(data.get("value") ?? ""),
              }),
            () => form.reset(),
          );
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="fact-label" className="text-[13px] font-medium">
            Fact
          </label>
          <input id="fact-label" name="label" required placeholder="Opening hours" className={INPUT} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="fact-value" className="text-[13px] font-medium">
            Value
          </label>
          <input id="fact-value" name="value" required placeholder="Mon to Fri, 9 to 17" className={INPUT} />
        </div>
        <Button type="submit" variant="secondary" loading={add.pending} disabled={!canEdit}>
          Add fact
        </Button>
      </form>
    </div>
  );
}

export function BrandKitForm({
  org,
  siteId,
  canEdit,
  primary,
  secondary,
  banned,
}: Ids & { primary: string; secondary: string; banned: string[] }) {
  const { pending, run } = useAction();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        run(() =>
          saveBrandKit(org, siteId, {
            primary: String(data.get("primary") ?? ""),
            secondary: String(data.get("secondary") ?? ""),
            bannedClaims: String(data.get("banned") ?? ""),
          }),
        );
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { name: "primary", label: "Main colour", value: primary },
          { name: "secondary", label: "Second colour", value: secondary },
        ].map((c) => (
          <div key={c.name} className="flex flex-col gap-1">
            <label htmlFor={`brand-${c.name}`} className="text-[13px] font-medium">
              {c.label} <span className="font-normal text-muted">(optional)</span>
            </label>
            <input
              id={`brand-${c.name}`}
              name={c.name}
              defaultValue={c.value}
              placeholder="#1F6FEB"
              pattern="#[0-9a-fA-F]{6}"
              spellCheck={false}
              className={cn(INPUT, "font-mono")}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="brand-banned" className="text-[13px] font-medium">
          Claims agents must never make
        </label>
        <textarea
          id="brand-banned"
          name="banned"
          rows={3}
          defaultValue={banned.join("\n")}
          placeholder={"Cheapest in Copenhagen\nGuaranteed results"}
          className="rounded-[8px] border border-line bg-surface-2 px-3 py-2 text-[16px] placeholder:text-muted focus:border-line-strong md:text-[14px]"
        />
        <p className="text-[13px] text-muted">
          One per line. The Judge blocks any change that makes one of them.
        </p>
      </div>
      <Button type="submit" variant="secondary" loading={pending} disabled={!canEdit} className="self-start">
        Save brand kit
      </Button>
    </form>
  );
}

export function ApproverForm({
  org,
  siteId,
  canEdit,
  members,
  current,
}: Ids & { members: string[]; current: string }) {
  const { pending, run } = useAction();
  return (
    <form
      className="flex flex-col gap-3 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const email = String(new FormData(e.currentTarget).get("approver") ?? "");
        run(() => saveApprover(org, siteId, email));
      }}
    >
      <div className="flex flex-1 flex-col gap-1">
        <label htmlFor="approver" className="text-[13px] font-medium">
          Approver email
        </label>
        <input
          id="approver"
          name="approver"
          type="email"
          required
          list="approver-members"
          autoComplete="email"
          defaultValue={current}
          aria-describedby="approver-help"
          className={INPUT}
        />
        <datalist id="approver-members">
          {members.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <p id="approver-help" className="text-[13px] text-muted">
          Pick someone on your team, or type a new email and we invite them as an approver.
        </p>
      </div>
      <Button type="submit" variant="secondary" loading={pending} disabled={!canEdit} className="sm:mb-6">
        Save approver
      </Button>
    </form>
  );
}

export interface CompetitorItem {
  id: string;
  name: string;
  domain: string;
  source: string;
}

export function CompetitorsForm({ org, siteId, canEdit, items }: Ids & { items: CompetitorItem[] }) {
  const add = useAction();
  const remove = useAction();
  return (
    <div className="flex flex-col gap-3">
      {items.length ? (
        <ul className="flex flex-wrap gap-2">
          {items.map((c) => (
            <li
              key={c.id}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-line bg-surface pr-1 pl-3 text-[13px]"
            >
              <span className="font-medium">{c.name}</span>
              <span className="font-mono text-[12px] text-muted">{c.domain}</span>
              {c.source !== "user" ? <span className="text-[12px] text-muted">suggested</span> : null}
              <button
                type="button"
                aria-label={`Remove ${c.name}`}
                disabled={!canEdit || remove.pending}
                onClick={() => remove.run(() => removeCompetitor(org, siteId, c.id))}
                className="touch-target grid size-6 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-50"
              >
                <X aria-hidden className="size-3.5" strokeWidth={1.75} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[14px] text-muted">
          No suggestions yet. Oracle and Rival suggest competitors from AI answers after the first panel runs.
        </p>
      )}
      <form
        className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = new FormData(form);
          add.run(
            () =>
              addCompetitor(org, siteId, {
                name: String(data.get("name") ?? ""),
                domain: String(data.get("domain") ?? ""),
              }),
            () => form.reset(),
          );
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="comp-name" className="text-[13px] font-medium">
            Name <span className="font-normal text-muted">(optional)</span>
          </label>
          <input id="comp-name" name="name" placeholder="Nordic Rooms" className={INPUT} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="comp-domain" className="text-[13px] font-medium">
            Website
          </label>
          <input id="comp-domain" name="domain" required placeholder="nordicrooms.dk" className={INPUT} />
        </div>
        <Button type="submit" variant="secondary" loading={add.pending} disabled={!canEdit}>
          Add competitor
        </Button>
      </form>
    </div>
  );
}
