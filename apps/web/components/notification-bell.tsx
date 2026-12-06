"use client";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import type { AgentName } from "@autopilot/core";
import { relativeTime, toMs } from "@/lib/format";
import { AgentGlyph } from "./agent-glyph";
import { cn } from "./ui/cn";

export interface NotificationItem {
  id: string;
  agent: AgentName;
  kind: "waiting_approval" | "error" | "finding" | "published" | "rolled_back";
  message: string;
  createdAt: string;
  href: string;
}

/** The heading above each row, and the colour it is written in. */
const LABEL: Record<NotificationItem["kind"], { text: string; className: string }> = {
  waiting_approval: { text: "Waiting for your approval", className: "text-warn" },
  error: { text: "hit an error", className: "text-bad" },
  finding: { text: "Found on your site", className: "text-muted" },
  published: { text: "Now live on your site", className: "text-good" },
  rolled_back: { text: "Undone on your site", className: "text-bad" },
};

/** Recent moments on this site, so someone who looked away can catch up. A dot marks new ones. */
export function NotificationBell({ siteId, items }: { siteId: string; items: NotificationItem[] }) {
  const [open, setOpen] = useState(false);
  const [seenAt, setSeenAt] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const storageKey = `autopilot:bell-seen:${siteId}`;

  useEffect(() => {
    setSeenAt(Number(window.localStorage.getItem(storageKey) ?? 0));
  }, [storageKey]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const newest = items.reduce((m, i) => Math.max(m, toMs(i.createdAt)), 0);
  const unread = seenAt !== null && newest > seenAt;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && newest) {
      window.localStorage.setItem(storageKey, String(newest));
      setSeenAt(newest);
    }
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={unread ? "Notifications, new items" : "Notifications"}
        className="touch-target relative grid size-9 place-items-center rounded-[8px] text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
      >
        <Bell aria-hidden className="size-[18px]" strokeWidth={1.75} />
        {unread ? (
          <span
            aria-hidden
            className="absolute top-2 right-2 size-2 rounded-full border-2 border-bg bg-warn"
          />
        ) : null}
      </button>
      {open ? (
        <div
          id={panelId}
          role="region"
          aria-label="Notifications"
          className="fixed inset-x-4 top-16 z-40 rounded-[10px] border border-line bg-surface shadow-[var(--shadow-pop)] sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-[380px]"
        >
          <p className="border-b border-line px-4 py-3 text-[14px] font-semibold">Needs you</p>
          {items.length === 0 ? (
            <p className="px-4 py-5 text-[13px] leading-5 text-muted">
              Nothing waiting. Changes that need your approval and agent errors show up here.
            </p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto py-1">
              {items.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.href}
                    onClick={() => setOpen(false)}
                    className="flex min-h-11 gap-3 px-4 py-2.5 hover:bg-surface-2"
                  >
                    <AgentGlyph name={n.agent} size={16} className="mt-0.5 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 text-[13px] leading-5">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={cn("font-medium", LABEL[n.kind].className)}>
                          {n.kind === "error" ? `${n.agent} ${LABEL.error.text}` : LABEL[n.kind].text}
                        </span>
                        <time
                          dateTime={n.createdAt}
                          className="tabular shrink-0 font-mono text-[12px] text-muted"
                        >
                          {relativeTime(n.createdAt)}
                        </time>
                      </span>
                      <span className="line-clamp-2 text-fg">{n.message}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
