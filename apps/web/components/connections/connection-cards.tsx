"use client";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { cn } from "@/components/ui/cn";
import {
  CHECKLIST,
  GROUP_LABEL,
  STATUS_LABEL,
  type ChecklistGroup,
  type ChecklistItem,
  type ChecklistKey,
  type ConnectionStatus,
} from "./checklist";
import { KeyForm } from "@/components/onboarding/key-cards";
import { KEY_FORMS } from "@/components/onboarding/key-fields";
import type { KeyKind } from "@/components/onboarding/types";
import type { KeyContext } from "@/components/onboarding/key-cards";

/**
 * Cards that take a key straight here, rather than sending somebody back through onboarding.
 *
 * A key is the one thing a client adds after they are set up, usually months later when they decide
 * they want their own assistant account, and making them walk the whole wizard again for one field
 * is the sort of thing that means it never gets done.
 */
const KEY_CARDS: Partial<Record<ChecklistKey, KeyKind[]>> = {
  ai_assistants: ["ai_openai", "ai_anthropic", "ai_gemini", "ai_perplexity"],
  serp: ["serp"],
};

const KEY_TITLE: Record<string, string> = {
  ai_openai: "ChatGPT, from OpenAI",
  ai_anthropic: "Claude, from Anthropic",
  ai_gemini: "Gemini, from Google",
  ai_perplexity: "Perplexity",
  serp: "DataForSEO",
};

export interface KeyState {
  status: ConnectionStatus;
  /** One plain line about what is connected, like "2 competitors" or "studionord.dk". */
  detail?: string;
}

const GROUPS: ChecklistGroup[] = ["start", "change", "measure"];

export function ConnectionCards({
  states,
  factsHref,
  approvalsHref,
  keyCtx,
}: {
  states: Record<ChecklistKey, KeyState>;
  factsHref: string;
  approvalsHref: string;
  keyCtx: KeyContext;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openKey = params.get("key");
  const open = CHECKLIST.find((c) => c.key === openKey) ?? null;
  const returnTo = useRef<ChecklistKey | null>(open?.key ?? null);

  // The drawer is driven by the URL, so focus goes back to its opener once the key leaves the URL.
  useEffect(() => {
    if (openKey || !returnTo.current) return;
    const key = returnTo.current;
    returnTo.current = null;
    const t = setTimeout(() => document.querySelector<HTMLElement>(`[data-opener="${key}"]`)?.focus(), 0);
    return () => clearTimeout(t);
  }, [openKey]);

  function select(key: ChecklistKey | null) {
    if (key) returnTo.current = key;
    const next = new URLSearchParams(params.toString());
    if (key) next.set("key", key);
    else next.delete("key");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  return (
    <>
      {GROUPS.map((g) => {
        const items = CHECKLIST.filter((c) => c.group === g);
        const done = items.filter((c) => states[c.key].status === "connected").length;
        return (
          <section key={g} aria-labelledby={`group-${g}`} className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <div>
                <h2 id={`group-${g}`} className="text-[16px] font-semibold">
                  {GROUP_LABEL[g].title}
                </h2>
                <p className="text-[13px] text-muted">{GROUP_LABEL[g].plain}</p>
              </div>
              <p className="tabular text-[13px] text-muted">
                {done} of {items.length} connected
              </p>
            </div>
            <ul
              className={cn(
                "grid gap-3 sm:grid-cols-2",
                g === "measure" ? "xl:grid-cols-4" : "xl:grid-cols-3",
              )}
            >
              {items.map((c) => (
                <KeyCard key={c.key} item={c} state={states[c.key]} onOpen={() => select(c.key)} />
              ))}
            </ul>
          </section>
        );
      })}

      <Drawer
        open={open !== null}
        onClose={() => select(null)}
        title={open?.title ?? "Connection"}
        description={open ? `${open.need}. ${open.why}` : undefined}
      >
        {open ? (
          <KeyDetail
            item={open}
            state={states[open.key]}
            factsHref={factsHref}
            approvalsHref={approvalsHref}
            keyCtx={keyCtx}
            onSaved={() => router.refresh()}
          />
        ) : null}
      </Drawer>
    </>
  );
}

function KeyCard({ item, state, onOpen }: { item: ChecklistItem; state: KeyState; onOpen: () => void }) {
  const connected = state.status === "connected";
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-[10px] border bg-surface p-4",
        state.status === "needs_attention" ? "border-warn/50" : "border-line",
      )}
    >
      <div className="flex items-start gap-3">
        <span aria-hidden className="tabular mt-0.5 w-5 shrink-0 font-mono text-[12px] text-muted">
          {String(item.n).padStart(2, "0")}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold">{item.title}</h3>
          <p className="text-[12px] text-muted">{item.need}</p>
        </div>
        <ConnectionPill status={state.status} />
      </div>
      <div className="flex flex-col gap-1 pl-8 text-[13px]">
        {state.detail ? (
          <p className={state.status === "needs_attention" ? "text-warn" : "truncate"}>{state.detail}</p>
        ) : (
          <p className="text-muted">{item.why}</p>
        )}
        <p>
          <span className="text-muted">Unlocks: </span>
          {item.unlocks}
        </p>
      </div>
      <div className="mt-auto pl-8">
        <Button size="sm" variant="secondary" data-opener={item.key} onClick={onOpen}>
          {connected ? "Details..." : "Connect..."}
        </Button>
      </div>
    </li>
  );
}

export function ConnectionPill({ status }: { status: ConnectionStatus }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[12px] font-medium",
        status === "connected" && "border-ok/50 text-ok",
        status === "connecting" && "border-line-strong text-fg",
        status === "needs_attention" && "border-warn/60 text-warn",
        status === "not_connected" && "border-line text-muted",
      )}
    >
      {status === "connected" ? (
        <Check aria-hidden className="size-3" strokeWidth={2.5} />
      ) : status === "connecting" ? (
        <span aria-hidden className="relative h-1 w-3 overflow-hidden rounded-full bg-fg/20">
          <span className="shimmer absolute inset-y-0 w-1.5 rounded-full bg-fg" />
        </span>
      ) : status === "needs_attention" ? (
        <span aria-hidden className="size-2 rounded-full border-2 border-warn" />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full bg-muted/70" />
      )}
      {STATUS_LABEL[status]}
    </span>
  );
}

function KeyDetail({
  item,
  state,
  factsHref,
  approvalsHref,
  keyCtx,
  onSaved,
}: {
  item: ChecklistItem;
  state: KeyState;
  factsHref: string;
  approvalsHref: string;
  keyCtx: KeyContext;
  onSaved: () => void;
}) {
  return (
    <div className="flex flex-col gap-5 text-[14px]">
      <div className="flex flex-wrap items-center gap-2">
        <ConnectionPill status={state.status} />
        {state.detail ? <span className="text-[13px] text-muted">{state.detail}</span> : null}
      </div>
      <div className="rounded-[8px] border border-line p-3">
        <p className="text-[13px] text-muted">Unlocks</p>
        <p className="mt-1">{item.unlocks}</p>
      </div>
      <section aria-labelledby="how-h">
        <h3 id="how-h" className="mb-2 text-[14px] font-semibold">
          How to hand it over
        </h3>
        <ol className="flex flex-col gap-2">
          {item.steps.map((s, i) => (
            <li key={i} className="flex gap-3">
              <span
                aria-hidden
                className="tabular grid size-6 shrink-0 place-items-center rounded-full border border-line text-[12px] text-muted"
              >
                {i + 1}
              </span>
              <span className="pt-0.5">{s}</span>
            </li>
          ))}
        </ol>
      </section>
      {item.key === "brand_kit" ? (
        <Link
          href={factsHref}
          className="touch-target inline-flex h-9 items-center self-start rounded-[8px] border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-line-strong"
        >
          Open Facts
        </Link>
      ) : null}
      {item.key === "approver" ? (
        <Link
          href={approvalsHref}
          className="touch-target inline-flex h-9 items-center self-start rounded-[8px] border border-line bg-surface-2 px-3.5 text-[14px] font-medium hover:border-line-strong"
        >
          Open Approvals
        </Link>
      ) : null}
      {KEY_CARDS[item.key] ? (
        <section aria-labelledby="keys-h" className="flex flex-col gap-5">
          <h3 id="keys-h" className="text-[14px] font-semibold">
            Paste a key
          </h3>
          {KEY_CARDS[item.key]!.map((kind) => (
            <div key={kind} className="rounded-[8px] border border-line p-4">
              <p className="mb-3 text-[13px] font-medium">{KEY_TITLE[kind]}</p>
              <KeyForm kind={kind} spec={KEY_FORMS[kind]} ctx={keyCtx} onDone={onSaved} />
            </div>
          ))}
        </section>
      ) : null}
      {item.comingNext && state.status !== "connected" ? (
        <p className="rounded-[8px] border border-line bg-surface-2 p-3 text-[13px]">
          <span className="font-medium">Coming in the next release.</span>{" "}
          <span className="text-muted">
            The one click connect flow for {item.title.toLowerCase()} is not built yet. Nothing on your site
            is blocked: agents that need it say so on their card and skip that step.
          </span>
        </p>
      ) : null}
    </div>
  );
}
