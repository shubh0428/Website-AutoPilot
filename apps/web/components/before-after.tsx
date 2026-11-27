"use client";
import { useCallback, useId, useRef, useState } from "react";
import { cn } from "./ui/cn";

export type BeforeAfterPane =
  { kind: "image"; src: string; alt: string } | { kind: "text"; content: React.ReactNode };

export interface BeforeAfterProps {
  before: BeforeAfterPane;
  after: BeforeAfterPane;
  /** Accessible name of the slider. */
  label?: string;
  beforeLabel?: string;
  afterLabel?: string;
  /** Starting split, 0 to 100 (share of the frame showing "before"). */
  initial?: number;
  /** CSS aspect ratio for image panes, for example "16 / 10". Text panes size to their content. */
  aspect?: string;
  className?: string;
}

const clamp = (n: number) => Math.min(100, Math.max(0, n));

/**
 * Before and after comparison. The "before" pane sits on top and is clipped at the split.
 * The range input is the single keyboard control: arrows move 1 step, Page Up and Down 10, Home and End jump.
 * Pointer drag on the frame works too.
 */
export function BeforeAfter({
  before,
  after,
  label = "Before and after comparison",
  beforeLabel = "Before",
  afterLabel = "After",
  initial = 50,
  aspect,
  className,
}: BeforeAfterProps) {
  const [pos, setPos] = useState(clamp(initial));
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const id = useId();

  const fromPointer = useCallback((clientX: number) => {
    const r = frame.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    setPos(clamp(Math.round(((clientX - r.left) / r.width) * 100)));
  }, []);

  const hasImage = before.kind === "image" || after.kind === "image";

  return (
    <figure className={cn("m-0 flex flex-col gap-2", className)}>
      <div
        ref={frame}
        className="relative grid cursor-ew-resize touch-pan-y overflow-hidden rounded-[8px] border border-line bg-surface-2 select-none"
        style={hasImage && aspect ? { aspectRatio: aspect } : undefined}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          fromPointer(e.clientX);
        }}
        onPointerMove={(e) => dragging.current && fromPointer(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
      >
        <Pane pane={after} />
        <div
          className="[grid-area:1/1]"
          style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
          aria-hidden={pos === 0 || undefined}
        >
          <Pane pane={before} />
        </div>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-accent"
          style={{ left: `${pos}%` }}
        />
        <span className="pointer-events-none absolute top-2 left-2 rounded-full border border-line bg-surface px-2 py-0.5 text-[12px] font-medium">
          {beforeLabel}
        </span>
        <span className="pointer-events-none absolute top-2 right-2 rounded-full border border-line bg-surface px-2 py-0.5 text-[12px] font-medium">
          {afterLabel}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-[12px] text-muted" aria-hidden>
          {beforeLabel}
        </span>
        <input
          id={id}
          type="range"
          min={0}
          max={100}
          step={1}
          value={pos}
          aria-label={label}
          aria-valuetext={`${pos} percent ${beforeLabel.toLowerCase()}, ${100 - pos} percent ${afterLabel.toLowerCase()}`}
          onChange={(e) => setPos(clamp(Number(e.target.value)))}
          className="touch-target h-6 flex-1 cursor-ew-resize accent-[var(--accent)]"
        />
        <span className="text-[12px] text-muted" aria-hidden>
          {afterLabel}
        </span>
      </div>
    </figure>
  );
}

function Pane({ pane }: { pane: BeforeAfterPane }) {
  if (pane.kind === "image") {
    return (
      // Screenshots come from storage or the preview host; next/image would need every host configured.
      <img
        src={pane.src}
        alt={pane.alt}
        draggable={false}
        className="h-full w-full object-cover object-top [grid-area:1/1]"
      />
    );
  }
  return (
    <div className="h-full bg-surface-2 px-4 pt-10 pb-4 text-[13px] leading-5 [grid-area:1/1]">
      {pane.content}
    </div>
  );
}
