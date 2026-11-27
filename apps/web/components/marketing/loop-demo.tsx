import { LOOP } from "./content";

/**
 * The 6 stage loop with a sample fix travelling through it. Effect: scroll triggered demo
 * (scroll-effects.ts sets [data-active], [data-pending] and [data-on]). Without effects the full log shows.
 */
export function LoopDemo() {
  return (
    <section
      id="loop"
      data-fx="loop"
      aria-labelledby="loop-heading"
      className="mx-auto flex min-h-dvh w-full max-w-[1200px] flex-col justify-center px-5 py-24 lg:py-16"
    >
      <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr] lg:gap-x-16">
        <div className="flex flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <h2 id="loop-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
            One loop, run every week
          </h2>
          <p className="max-w-[48ch] text-[16px] text-muted">
            Every problem goes through the same six stages, from the first look to the day after it went live.
            Follow one real kind of fix through it.
          </p>
        </div>

        <div
          data-loop-card
          className="flex flex-col gap-4 self-start rounded-[10px] border border-line bg-surface p-4 md:p-5 lg:col-start-1 lg:row-start-2"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <p className="text-[13px] text-muted">Sample fix</p>
              <p className="text-[16px] font-semibold">Add a main heading to the home page</p>
            </div>
            <span className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-ok/50 px-2 text-[12px] font-medium text-ok">
              <span aria-hidden className="size-1.5 rounded-full bg-ok" />
              Green
            </span>
          </div>
          <ol aria-hidden className="grid grid-cols-6 gap-1.5">
            {LOOP.map((s) => (
              <li
                key={s.label}
                data-stage-seg
                className="h-1 rounded-full bg-accent transition-colors duration-200"
              />
            ))}
          </ol>
          <ol aria-label="Sample fix log" className="flex flex-col gap-2 font-mono text-[13px]">
            {LOOP.map((s, i) => (
              <li key={s.label} data-stage-log className="flex gap-3">
                <span className="tabular shrink-0 text-muted">{i + 1}</span>
                <span>{s.log}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="relative flex gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {/* The rail the sample fix travels down. */}
          <div aria-hidden data-loop-rail className="relative w-px shrink-0 bg-line-strong">
            <span data-loop-fill className="absolute inset-0 origin-top bg-accent" />
            <span
              data-loop-token
              className="absolute top-0 left-1/2 size-3 -translate-x-1/2 rounded-full border-2 border-bg bg-accent"
            />
          </div>
          <ol className="flex flex-1 flex-col gap-2">
            {LOOP.map((s, i) => (
              <li
                key={s.label}
                data-stage-row
                className="flex flex-col gap-1 rounded-[10px] border border-line bg-surface px-4 py-3 transition-colors duration-200 data-[active]:border-accent/60 data-[active]:bg-surface-2"
              >
                <div className="flex items-baseline gap-3">
                  <span className="tabular font-mono text-[13px] text-muted">{i + 1}</span>
                  <h3 className="text-[16px] font-semibold">{s.label}</h3>
                  <span className="ml-auto hidden truncate text-[13px] text-muted lg:inline">
                    {s.agents.join(", ")}
                  </span>
                </div>
                <p className="text-[14px] text-muted">{s.what}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
