"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/toast";
import { resolveConflict, setConflictStatus } from "@/app/(app)/[org]/sites/[siteId]/facts/actions";
import { factLabel, factText, placeLabel } from "./fact-format";

export interface ConflictRow {
  id: string;
  key: string;
  values: { value: unknown; where_found?: string[] }[];
  created_at: string;
}

export function FactConflicts({
  siteId,
  conflicts,
  canEdit,
}: {
  siteId: string;
  conflicts: ConflictRow[];
  canEdit: boolean;
}) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const router = useRouter();
  const open = conflicts.filter((c) => !hidden.has(c.id));

  const hide = (id: string, on: boolean) =>
    setHidden((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  async function pick(c: ConflictRow, index: number) {
    setBusy(`${c.id}:${index}`);
    const res = await resolveConflict(siteId, c.id, index);
    setBusy(null);
    if (!res.ok) {
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    hide(c.id, true);
    toast.show({
      message: `${factLabel(c.key)} is now "${factText(c.values[index]?.value)}". Ledger will flag pages that still say otherwise.`,
    });
    router.refresh();
  }

  async function ignore(c: ConflictRow) {
    hide(c.id, true);
    const res = await setConflictStatus(siteId, c.id, "ignored");
    if (!res.ok) {
      hide(c.id, false);
      toast.show({ message: res.error, tone: "error" });
      return;
    }
    toast.show({
      message: `Ignored the ${factLabel(c.key).toLowerCase()} conflict.`,
      undo: async () => {
        hide(c.id, false);
        const back = await setConflictStatus(siteId, c.id, "open");
        if (!back.ok) {
          hide(c.id, true);
          toast.show({ message: back.error, tone: "error" });
        } else router.refresh();
      },
    });
    router.refresh();
  }

  return (
    <section aria-labelledby="conflicts-h" className="flex flex-col gap-3">
      <div>
        <h2 id="conflicts-h" className="text-[16px] font-semibold">
          Conflicts
        </h2>
        <p className="text-[13px] text-muted">
          Places where your site says two different things. Google and AI assistants trust a business less
          when its facts disagree.
        </p>
      </div>
      {open.length === 0 ? (
        <p className="rounded-[10px] border border-line bg-surface p-4 text-[14px] text-muted">
          No open conflicts. Ledger compares every page after each scan and lists any contradiction here.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {open.map((c) => (
            <li key={c.id} className="rounded-[10px] border border-warn/50 bg-surface p-4">
              <div className="flex flex-wrap items-start gap-3">
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" strokeWidth={1.75} />
                <div className="min-w-0 flex-1">
                  <h3 className="text-[14px] font-semibold">{factLabel(c.key)}</h3>
                  <p className="text-[13px] text-muted">
                    Found {c.values.length} different values. Pick the true one and Ledger will mark the other
                    pages for a fix.
                  </p>
                </div>
                {canEdit ? (
                  <Button size="sm" variant="ghost" onClick={() => ignore(c)}>
                    Ignore
                  </Button>
                ) : null}
              </div>
              <ul className="mt-3 grid gap-2 md:grid-cols-2">
                {c.values.map((v, i) => (
                  <li
                    key={i}
                    className="flex flex-col gap-2 rounded-[8px] border border-line bg-surface-2 p-3"
                  >
                    <p className="text-[16px] font-semibold break-words">{factText(v.value)}</p>
                    <div className="text-[13px]">
                      <p className="text-muted">
                        Found on {v.where_found?.length ?? 0} {v.where_found?.length === 1 ? "page" : "pages"}
                      </p>
                      <ul className="mt-1 flex flex-col gap-0.5">
                        {(v.where_found ?? []).map((url) => (
                          <li key={url} className="min-w-0">
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="touch-target inline-flex min-h-6 max-w-full items-center gap-1 underline decoration-line-strong underline-offset-4 hover:decoration-fg"
                            >
                              <span className="truncate">{placeLabel(url)}</span>
                              <ExternalLink aria-hidden className="size-3.5 shrink-0 text-muted" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                    {canEdit ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="self-start"
                        loading={busy === `${c.id}:${i}`}
                        disabled={busy !== null}
                        onClick={() => pick(c, i)}
                      >
                        Use this value
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
