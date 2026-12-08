"use client";
// The Design tab's page tabs: one per page the crawler found, in the site's own navigation order.
//
// No tab is written in code. The labels, the order and the pills all come from site_structure, so a
// site with nine pages gets nine tabs and a site with two gets two.

import { useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { PageDesignStage, PageStructure } from "@autopilot/core";
import { scanSiteStructure } from "@/app/(app)/[org]/sites/[siteId]/design/structure-actions";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { PanelSkeleton, TabStripSkeleton } from "./skeleton";
import type { PageTabView } from "./structure";

/** Which page the tabs are showing. Kept in the address so a link to one page still opens it. */
export const PAGE_PARAM = "page";

/**
 * The pill. Its state is in the words, not only in the border colour, so it reads the same to
 * somebody using a screen reader as it does to somebody looking at it.
 */
export function StagePill({ stage, text }: { stage: PageDesignStage; text: string }) {
  return (
    <span
      data-stage={stage}
      className={cn(
        "inline-flex h-5 items-center rounded-full border px-1.5 text-[11px] font-medium",
        stage === "not_started" && "border-line text-muted",
        stage === "brief_in_progress" && "border-line-strong text-fg",
        stage === "options_ready" && "border-warn/60 text-warn",
        stage === "picked_building" && "border-accent/40 text-fg",
        stage === "preview_published" && "border-accent/40 text-accent",
        stage === "live" && "border-accent/50 text-accent",
      )}
    >
      {text}
    </span>
  );
}

/**
 * A real tab set: arrow keys move between the tabs, Enter or Space opens one, and the panel is tied
 * to the tab that opened it. Opening a page paints its skeleton on the click, and the real panel
 * fades in over the top when it arrives.
 */
export function DesignTabs({
  tabs,
  selectedPath,
  children,
}: {
  tabs: PageTabView[];
  selectedPath: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [wanted, setWanted] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);

  const selected = pending && wanted ? wanted : selectedPath;
  const selectedIndex = Math.max(
    0,
    tabs.findIndex((t) => t.path === selected),
  );

  function open(path: string) {
    if (path === selectedPath) return;
    // The tab looks open the moment it is clicked, and the panel under it shows its skeleton.
    setWanted(path);
    const next = new URLSearchParams(searchParams.toString());
    next.set(PAGE_PARAM, path);
    startTransition(() => router.replace(`?${next.toString()}`, { scroll: false }));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 };
    const step = moves[event.key];
    let target = -1;
    if (step !== undefined) target = (selectedIndex + step + tabs.length) % tabs.length;
    if (event.key === "Home") target = 0;
    if (event.key === "End") target = tabs.length - 1;
    if (target < 0) return;
    event.preventDefault();
    const button = strip.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target];
    button?.focus();
  }

  return (
    <div className="flex flex-col gap-4">
      <div
        ref={strip}
        role="tablist"
        aria-label="Pages on this site"
        onKeyDown={onKeyDown}
        className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1"
      >
        {tabs.map((tab, i) => {
          const isSelected = tab.path === selected;
          return (
            <button
              key={tab.path}
              id={`design-tab-${i}`}
              role="tab"
              type="button"
              aria-selected={isSelected}
              aria-controls="design-panel"
              tabIndex={isSelected ? 0 : -1}
              title={tab.fullTitle}
              onClick={() => open(tab.path)}
              className={cn(
                "touch-target flex shrink-0 flex-col items-start gap-1 rounded-[8px] border px-3 py-2 text-left",
                "transition-[background-color,border-color] duration-150",
                isSelected
                  ? "border-line-strong bg-surface-2"
                  : "border-line bg-surface hover:border-line-strong",
              )}
            >
              <span className="max-w-[22ch] truncate text-[13px] font-medium">{tab.label}</span>
              <StagePill stage={tab.stage} text={tab.statusText} />
            </button>
          );
        })}
      </div>

      <div
        id="design-panel"
        role="tabpanel"
        aria-labelledby={`design-tab-${selectedIndex}`}
        tabIndex={0}
        className="focus-visible:outline-none"
      >
        {pending ? <PanelSkeleton /> : children}
      </div>
    </div>
  );
}

/**
 * Where the brief for the open page is drawn. It is handed the page exactly as the crawler found it
 * and the site it belongs to, and it draws whatever is put inside it.
 */
export function BriefSlot({
  siteId,
  page,
  children,
}: {
  siteId: string;
  page: PageStructure;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={`Brief for ${page.title ?? page.path}`}
      data-site-id={siteId}
      data-path={page.path}
      className="flex flex-col gap-4"
    >
      {children}
    </section>
  );
}

/**
 * The one action a site with nothing crawled yet can take. The scan reads every page and writes
 * down what each one is made of, which is what the tabs are built from.
 */
export function ScanSiteCard({ siteId, canScan }: { siteId: string; canScan: boolean }) {
  const [queued, setQueued] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function scan() {
    // The reading state shows on the click, before the queue has answered.
    setQueued(true);
    setBusy(true);
    const res = await scanSiteStructure(siteId);
    setBusy(false);
    if (!res.ok) {
      setQueued(false);
      toast.show({ message: res.error, tone: "error" });
    }
  }

  if (queued) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-[10px] border border-line bg-surface p-4">
          <h2 className="text-[16px] font-semibold">Reading your site</h2>
          <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
            We are going through your pages now. Each page appears as its own tab here as soon as it has been
            read, usually within a few minutes.
          </p>
        </div>
        <TabStripSkeleton />
      </div>
    );
  }

  return (
    <section aria-labelledby="scan-site" className="rounded-[10px] border border-line bg-surface p-4">
      <h2 id="scan-site" className="text-[16px] font-semibold">
        Scan this site
      </h2>
      <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
        We read every page on your site and list what each one is made of, band by band, so you can brief a
        redesign one part at a time.
      </p>
      <div className="mt-3 flex items-center gap-3">
        <Button variant="primary" onClick={scan} loading={busy} disabled={!canScan}>
          Scan this site
        </Button>
        {canScan ? null : (
          <span className="text-[13px] text-muted">Only owners and admins can start a scan.</span>
        )}
      </div>
    </section>
  );
}
