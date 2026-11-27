"use client";
import { cn } from "@/components/ui/cn";

/** Accessible on/off switch. The button is the hit area; the track inside is the visual. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "touch-target inline-flex h-7 shrink-0 items-center justify-center rounded-[8px] px-0.5",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex h-5 w-9 items-center rounded-full border p-0.5 transition-colors duration-150",
          checked ? "border-accent bg-accent" : "border-line-strong bg-surface-2",
        )}
      >
        <span
          className={cn(
            "size-3.5 rounded-full transition-transform duration-150 ease-out",
            checked ? "translate-x-4 bg-accent-ink" : "translate-x-0 bg-muted",
          )}
        />
      </span>
    </button>
  );
}
