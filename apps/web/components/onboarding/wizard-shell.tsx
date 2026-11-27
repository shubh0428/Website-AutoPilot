import Link from "next/link";
import { Check } from "lucide-react";
import { STEPS } from "@/app/(app)/onboarding/_lib/steps";
import { cn } from "@/components/ui/cn";

/**
 * Frame for every wizard step: the 8 steps (spec section 9) as a list on wide screens and a progress line on
 * phones. Steps already reached are links; the rest are plain text until the owner gets there.
 */
export function WizardShell({
  current,
  reached,
  base,
  domain,
  children,
}: {
  current: number;
  reached: number;
  /** `/onboarding/<org>/<siteId>`, or null before the site exists. */
  base: string | null;
  domain?: string;
  children: React.ReactNode;
}) {
  const step = STEPS[current - 1]!;
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1120px] flex-col px-4 pb-16 md:px-6">
      <header className="flex h-14 items-center justify-between gap-3 border-b border-line">
        <Link href="/app" className="touch-target inline-flex h-8 items-center text-[14px] font-semibold">
          Autopilot Core
        </Link>
        {domain ? (
          <span className="max-w-[60%] truncate rounded-full border border-line px-2.5 py-0.5 font-mono text-[12px] text-muted">
            {domain}
          </span>
        ) : null}
      </header>

      <div className="grid gap-8 pt-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-12 lg:pt-10">
        <nav aria-label="Setup steps" className="lg:sticky lg:top-8 lg:self-start">
          {/* Phones and tablets: one segment per step; steps already reached are links. */}
          <ol className="flex gap-1 lg:hidden">
            {STEPS.map((s) => {
              const bar = (
                <span
                  aria-hidden
                  className={cn(
                    "block h-1 w-full rounded-full",
                    s.n < current ? "bg-ok" : s.n === current ? "bg-accent" : "bg-surface-2",
                  )}
                />
              );
              const label = `Step ${s.n}: ${s.name}`;
              return (
                <li key={s.n} className="flex-1">
                  {base !== null && s.n <= reached ? (
                    <Link
                      href={`${base}/${s.n}`}
                      aria-label={label}
                      aria-current={s.n === current ? "step" : undefined}
                      className="touch-target flex h-6 items-center rounded-[8px]"
                    >
                      {bar}
                    </Link>
                  ) : (
                    <span
                      role="img"
                      aria-label={label}
                      aria-current={s.n === current ? "step" : undefined}
                      className="flex h-6 items-center"
                    >
                      {bar}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          <ol className="hidden flex-col gap-1 lg:flex">
            {STEPS.map((s) => {
              const done = s.n < reached && s.n !== current;
              const reachable = base !== null && s.n <= reached;
              const body = (
                <>
                  <span
                    aria-hidden
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full border text-[12px] tabular",
                      s.n === current
                        ? "border-accent bg-accent font-semibold text-accent-ink"
                        : done
                          ? "border-ok/60 text-ok"
                          : "border-line text-muted",
                    )}
                  >
                    {done ? <Check className="size-3.5" strokeWidth={2.5} /> : s.n}
                  </span>
                  <span className={cn("text-[14px]", s.n === current ? "font-semibold" : "text-muted")}>
                    {s.name}
                  </span>
                </>
              );
              return (
                <li key={s.n}>
                  {reachable ? (
                    <Link
                      href={`${base}/${s.n}`}
                      aria-current={s.n === current ? "step" : undefined}
                      className="flex min-h-9 items-center gap-3 rounded-[8px] px-2 hover:bg-surface-2"
                    >
                      {body}
                    </Link>
                  ) : (
                    <span
                      aria-current={s.n === current ? "step" : undefined}
                      className="flex min-h-9 items-center gap-3 px-2"
                    >
                      {body}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>

        <main className="flex min-w-0 flex-col gap-6">
          <div>
            <p className="text-[13px] text-muted">
              Step <span className="tabular">{current}</span> of{" "}
              <span className="tabular">{STEPS.length}</span>
            </p>
            <h1 className="mt-1 text-[24px] leading-8 font-semibold md:text-[32px] md:leading-10">
              {step.name}
            </h1>
            <p className="mt-1 max-w-[64ch] text-[14px] text-muted">{step.plain}</p>
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
