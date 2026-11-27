"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Inbox, Keyboard } from "lucide-react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { ApprovalCard } from "./approval-card";
import { DecisionDialog } from "./decision-dialog";
import { TierChip } from "./tier-chip";
import type { PendingApproval } from "./types";

type Decide = (
  ids: string[],
  decision: "approved" | "rejected",
  reason: string | null,
) => Promise<{ ok: true } | { ok: false; error: string; failed: string[] }>;

const UNDO_MS = 5000;

const SHORTCUTS: [string, string][] = [
  ["J", "Next change"],
  ["K", "Previous change"],
  ["A", "Approve"],
  ["R", "Reject, with an optional reason"],
  ["E", "Show or hide details"],
  ["?", "Show or hide this list"],
];

function typingIn(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
}

export function ApprovalQueue({
  items,
  basePath,
  canDecide,
  bulkGreen,
  emptyText,
  decide,
}: {
  items: PendingApproval[];
  basePath: string;
  canDecide: boolean;
  /** Bulk approve for Green items is offered during the trust month only. */
  bulkGreen: boolean;
  emptyText: string;
  decide: Decide;
}) {
  const toast = useToast();
  const params = useSearchParams();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set((params.get("open") ?? "").split(",").filter(Boolean)),
  );
  const [active, setActive] = useState(0);
  const [dialog, setDialog] = useState<{ kind: "reject"; id: string } | { kind: "bulk" } | null>(null);
  const [help, setHelp] = useState(false);
  const cards = useRef(new Map<string, HTMLElement>());

  const visible = useMemo(() => items.filter((i) => !hidden.has(i.id)), [items, hidden]);
  const greens = visible.filter((i) => i.tier === "green");
  const current = visible[Math.min(active, visible.length - 1)];

  const focusAt = useCallback(
    (index: number, list: PendingApproval[] = visible) => {
      const next = list[Math.max(0, Math.min(index, list.length - 1))];
      if (!next) return;
      setActive(list.indexOf(next));
      cards.current.get(next.id)?.focus();
    },
    [visible],
  );

  // Expanded cards live in the URL (?open=id,id) without a server round trip.
  const writeExpanded = useCallback((next: ReadonlySet<string>) => {
    setExpanded(next);
    const url = new URL(window.location.href);
    if (next.size) url.searchParams.set("open", [...next].join(","));
    else url.searchParams.delete("open");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  const toggle = useCallback(
    (id: string) => {
      const next = new Set(expanded);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeExpanded(next);
    },
    [expanded, writeExpanded],
  );

  /** Optimistic decision: the cards leave now, the RPC runs after the Undo window, errors bring them back. */
  const schedule = useCallback(
    (ids: string[], decision: "approved" | "rejected", reason: string | null) => {
      if (!ids.length) return;
      const idx = visible.findIndex((i) => i.id === ids[0]);
      const rest = visible.filter((i) => !ids.includes(i.id));
      setHidden((h) => new Set([...h, ...ids]));
      requestAnimationFrame(() => focusAt(Math.max(0, idx), rest));

      const restore = (back: string[]) =>
        setHidden((h) => new Set([...h].filter((id) => !back.includes(id))));
      const timer = setTimeout(async () => {
        try {
          const res = await decide(ids, decision, reason);
          if (!res.ok) {
            restore(res.failed);
            toast.show({ message: res.error, tone: "error" });
          }
        } catch {
          restore(ids);
          toast.show({ message: "The decision could not be saved. Check your connection.", tone: "error" });
        }
      }, UNDO_MS);

      const first = items.find((i) => i.id === ids[0]);
      const what = ids.length === 1 ? `"${first?.title ?? "change"}"` : `${ids.length} changes`;
      toast.show({
        message:
          decision === "approved"
            ? `Approved ${what}. Courier gets it in 5 seconds.`
            : `Rejected ${what}. Saving in 5 seconds.`,
        undo: () => {
          clearTimeout(timer);
          restore(ids);
        },
      });
    },
    [decide, focusAt, items, toast, visible],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typingIn(e.target)) return;
      if (dialog || document.querySelector("[role=dialog],[role=alertdialog]")) return;
      const key = e.key.toLowerCase();
      if (key === "?") {
        e.preventDefault();
        setHelp((h) => !h);
        return;
      }
      if (!current) return;
      const index = visible.indexOf(current);
      const inCard = document.activeElement?.closest("[data-approval-card]") != null;
      if (key === "j") {
        e.preventDefault();
        focusAt(inCard ? index + 1 : index);
      } else if (key === "k") {
        e.preventDefault();
        focusAt(inCard ? index - 1 : index);
      } else if (key === "e") {
        e.preventDefault();
        toggle(current.id);
      } else if (key === "a" && canDecide) {
        e.preventDefault();
        schedule([current.id], "approved", null);
      } else if (key === "r" && canDecide) {
        e.preventDefault();
        setDialog({ kind: "reject", id: current.id });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canDecide, current, dialog, focusAt, schedule, toggle, visible]);

  const rejecting = dialog?.kind === "reject" ? items.find((i) => i.id === dialog.id) : undefined;

  return (
    <section aria-labelledby="queue-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="queue-heading" className="text-[16px] font-semibold">
          Waiting for you <span className="tabular font-mono text-muted">{visible.length}</span>
        </h2>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {bulkGreen && canDecide && greens.length > 1 ? (
            <Button variant="secondary" onClick={() => setDialog({ kind: "bulk" })}>
              Approve all Green ({greens.length})...
            </Button>
          ) : null}
          <span className="hidden md:contents">
            <Button
              variant="ghost"
              aria-expanded={help}
              aria-controls="approval-shortcuts"
              onClick={() => setHelp((h) => !h)}
            >
              <Keyboard aria-hidden className="size-4" strokeWidth={1.75} />
              <kbd className="font-mono text-[12px]">?</kbd>
              <span>Shortcuts</span>
            </Button>
          </span>
        </div>
      </div>

      <div
        id="approval-shortcuts"
        hidden={!help}
        className="rounded-[10px] border border-line bg-surface p-4 text-[13px]"
      >
        <p className="mb-2 font-medium">Keyboard shortcuts</p>
        <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
          {SHORTCUTS.map(([k, label]) => (
            <div key={k} className="flex items-center gap-2">
              <dt>
                <kbd className="inline-grid h-6 min-w-6 place-items-center rounded-[8px] border border-line-strong bg-surface-2 px-1.5 font-mono text-[12px]">
                  {k}
                </kbd>
              </dt>
              <dd className="text-muted">{label}</dd>
            </div>
          ))}
        </dl>
        {!canDecide ? (
          <p className="mt-2 text-muted">
            Your role can look at changes; approving needs an approver or admin.
          </p>
        ) : null}
      </div>

      {visible.length ? (
        <ol className="flex flex-col gap-3">
          {visible.map((item, i) => (
            <li key={item.id}>
              <ApprovalCard
                ref={(el) => {
                  if (el) cards.current.set(item.id, el);
                  else cards.current.delete(item.id);
                }}
                item={item}
                basePath={basePath}
                active={item === current}
                expanded={expanded.has(item.id)}
                canDecide={canDecide}
                onFocusCard={() => setActive(i)}
                onApprove={() => schedule([item.id], "approved", null)}
                onReject={() => setDialog({ kind: "reject", id: item.id })}
                onToggle={() => toggle(item.id)}
              />
            </li>
          ))}
        </ol>
      ) : (
        <div className="flex items-start gap-3 rounded-[10px] border border-dashed border-line-strong p-6">
          <Inbox aria-hidden className="mt-0.5 size-5 shrink-0 text-muted" strokeWidth={1.75} />
          <p className="max-w-[60ch] text-[14px]">{emptyText}</p>
        </div>
      )}

      {!canDecide && visible.length ? (
        <p className="text-[13px] text-muted">
          You can look at these changes. Approving or rejecting needs an approver, admin or owner.
        </p>
      ) : null}

      <DecisionDialog
        open={dialog?.kind === "reject"}
        onCancel={() => setDialog(null)}
        onConfirm={(reason) => {
          if (rejecting) schedule([rejecting.id], "rejected", reason);
          setDialog(null);
        }}
        title="Reject this change?"
        description={
          rejecting
            ? `"${rejecting.title}" will not go live. The problem stays open so an agent can try another way.`
            : ""
        }
        confirmLabel="Reject change"
        confirmVariant="danger"
        withReason
      />

      <DecisionDialog
        open={dialog?.kind === "bulk"}
        onCancel={() => setDialog(null)}
        onConfirm={() => {
          schedule(
            greens.map((g) => g.id),
            "approved",
            null,
          );
          setDialog(null);
        }}
        title={`Approve ${greens.length} Green changes?`}
        description="Green changes are low risk and Judge passed them on a preview. Each one goes to Courier to publish."
        confirmLabel={`Approve ${greens.length} changes`}
        confirmVariant="primary"
      >
        <ul className="flex max-h-48 flex-col gap-2 overflow-y-auto text-[13px]">
          {greens.map((g) => (
            <li key={g.id} className="flex items-start gap-2">
              <TierChip tier="green" />
              <span className="pt-0.5">{g.title}</span>
            </li>
          ))}
        </ul>
      </DecisionDialog>
    </section>
  );
}
