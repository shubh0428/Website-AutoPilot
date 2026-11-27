import { forwardRef, type ButtonHTMLAttributes } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const styles: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-ink hover:brightness-110 active:brightness-95",
  secondary: "bg-surface-2 text-fg border border-line hover:border-line-strong",
  ghost: "text-fg hover:bg-surface-2",
  danger: "border border-bad/70 text-bad hover:bg-bad/10",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  loading?: boolean;
}

/** DESIGN.md: never two primary buttons side by side. Loading keeps the label. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", loading = false, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      data-variant={variant}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "touch-target inline-flex items-center justify-center gap-2 rounded-[8px] font-medium whitespace-nowrap",
        "transition-[filter,background-color,border-color] duration-150 disabled:cursor-not-allowed disabled:opacity-60",
        size === "md" ? "h-9 px-3.5 text-sm" : "h-7 px-2.5 text-[13px]",
        styles[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}
      {children}
    </button>
  );
});
