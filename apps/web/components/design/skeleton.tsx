// Grey shapes that paint straight away, in the place the real thing will take.
//
// This is a tool people use all day, so there is no entrance animation and no spinner standing in
// for a screen. The only movement is the shimmer that already exists in globals.css, and the one
// short fade when real content arrives over the top of a shape.

import type { ReactNode } from "react";
import { cn } from "@/components/ui/cn";

/** One grey shape. Sized by the caller so it sits where the real thing will. */
export function SkeletonBlock({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("relative block overflow-hidden rounded-[6px] bg-surface-2", className)}>
      <span className="shimmer absolute inset-y-0 w-1/3 bg-fg/5" />
    </span>
  );
}

/**
 * Wraps a skeleton so a screen reader is told the screen is still filling in, rather than being
 * read a row of empty boxes.
 */
export function SkeletonRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-3">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** The tab strip, before the list of pages has come back. */
export function TabStripSkeleton({ count = 4 }: { count?: number }) {
  return (
    <SkeletonRegion label="Loading your pages">
      <div className="flex gap-1.5">
        {Array.from({ length: count }, (_, i) => (
          <SkeletonBlock key={i} className="h-9 w-32 rounded-[8px]" />
        ))}
      </div>
    </SkeletonRegion>
  );
}

/** The panel under the tabs, before the page it belongs to has come back. */
export function PanelSkeleton() {
  return (
    <SkeletonRegion label="Loading this page">
      <div className="flex flex-col gap-4 rounded-[10px] border border-line bg-surface p-4">
        <div className="flex flex-col gap-2">
          <SkeletonBlock className="h-5 w-56" />
          <SkeletonBlock className="h-4 w-full max-w-[52ch]" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }, (_, i) => (
            <SkeletonBlock key={i} className="aspect-[16/10] w-full rounded-[8px]" />
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <SkeletonBlock className="h-4 w-2/3" />
          <SkeletonBlock className="h-4 w-1/2" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

/**
 * Real content arriving over a skeleton. Opacity only, one short step, and it is skipped entirely
 * for anybody who asked for less movement.
 */
export function Arrived({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("animate-[fade-in_160ms_var(--ease-out)]", className)}>{children}</div>;
}
