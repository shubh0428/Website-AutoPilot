"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { IssueView } from "./meta";
import { EvidenceBody } from "./parts";

const TOOLTIP_ID = "issue-evidence-preview";
const WIDTH = 380;
const MAX_HEIGHT = 320;
const HOVER_DELAY_MS = 350;

interface Shown {
  issue: IssueView;
  rect: DOMRect;
}

export interface PreviewHandlers {
  onMouseEnter: (e: React.MouseEvent<HTMLElement>) => void;
  onMouseLeave: () => void;
  onFocus: (e: React.FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
  "aria-describedby": string | undefined;
}

export interface EvidencePreview {
  /** Spread onto the row or card that shows the preview. */
  bind: (issue: IssueView) => PreviewHandlers;
  hide: () => void;
  /** The tooltip itself; render it once. */
  node: React.ReactNode;
}

function anchorRect(el: HTMLElement): DOMRect {
  return (el.querySelector<HTMLElement>("[data-preview-anchor]") ?? el).getBoundingClientRect();
}

/**
 * Evidence preview on hover (pointer devices, after a short delay) and on keyboard focus.
 * It is a tooltip: no interactive content, Escape and scrolling dismiss it, the drawer has the full links.
 */
export function useEvidencePreview(): EvidencePreview {
  const [shown, setShown] = useState<Shown | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const hide = useCallback(() => {
    clearTimeout(timer.current);
    setShown(null);
  }, []);

  useEffect(() => {
    if (!shown) return;
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [shown, hide]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const bind = (issue: IssueView): PreviewHandlers => ({
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      if (!window.matchMedia("(hover: hover)").matches) return;
      const el = e.currentTarget;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setShown({ issue, rect: anchorRect(el) }), HOVER_DELAY_MS);
    },
    onMouseLeave: hide,
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget || !e.currentTarget.matches(":focus-visible")) return;
      clearTimeout(timer.current);
      setShown({ issue, rect: anchorRect(e.currentTarget) });
    },
    onBlur: hide,
    "aria-describedby": shown?.issue.id === issue.id ? TOOLTIP_ID : undefined,
  });

  let node: React.ReactNode = null;
  if (shown) {
    const { rect, issue } = shown;
    const vw = window.innerWidth;
    const width = Math.min(WIDTH, vw - 32);
    const left = Math.max(16, Math.min(rect.left, vw - width - 16));
    const below = rect.bottom + 8 + MAX_HEIGHT < window.innerHeight;
    node = (
      <div
        id={TOOLTIP_ID}
        role="tooltip"
        style={{
          left,
          width,
          maxHeight: MAX_HEIGHT,
          ...(below ? { top: rect.bottom + 6 } : { bottom: window.innerHeight - rect.top + 6 }),
        }}
        className="pointer-events-none fixed z-40 flex animate-[fade-in_150ms_var(--ease-out)] flex-col gap-2 overflow-hidden rounded-[10px] border border-line bg-surface p-3 shadow-[var(--shadow-pop)]"
      >
        <div className="min-h-0 overflow-hidden">
          <EvidenceBody evidence={issue.evidence} maxUrls={3} maxSnippets={2} links={false} />
        </div>
        <p className="shrink-0 border-t border-line pt-2 text-[12px] text-muted">
          Open the issue for every link and detail.
        </p>
      </div>
    );
  }

  return { bind, hide, node };
}
