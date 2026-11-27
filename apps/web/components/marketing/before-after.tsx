import { ProofTag } from "@/components/scan/proof-tag";
import { cn } from "@/components/ui/cn";
import { BASELINE, BEFORE_AFTER } from "./content";

const CARDS = [
  {
    key: "before" as const,
    title: "Before",
    verified: true,
    note: `Measured by our scan on ${BASELINE.measuredOn}.`,
    score: BASELINE.botReadability,
  },
  {
    key: "after" as const,
    title: "After the planned fixes",
    verified: false,
    note: "Worked out from the fixes in the plan. Not measured yet.",
    score: 100,
  },
];

/** An anonymised example with scores before and after. Effect: 3D card zoom ([data-zoom-card]). */
export function BeforeAfter() {
  return (
    <section
      id="example"
      data-fx="zoom"
      aria-labelledby="example-heading"
      className="mx-auto w-full max-w-[1200px] px-5 py-24 md:py-32"
    >
      <div className="grid gap-12 lg:grid-cols-[minmax(0,4fr)_minmax(0,7fr)] lg:gap-16">
        <div className="flex flex-col gap-4">
          <span className="inline-flex h-6 w-fit items-center rounded-full border border-line-strong px-2 text-[12px] font-medium text-muted">
            Example, anonymised
          </span>
          <h2 id="example-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
            Before and after, on one property agency
          </h2>
          <p className="text-[16px] text-muted">
            A real site with a JavaScript home page. The before column is what our free scan measured. The
            after column is what Renderer, Lantern, Gatekeeper and Cartographer set out to change, so it is an
            estimate until Sentinel measures it live.
          </p>
        </div>
        <div className="grid gap-4 [perspective:1200px] sm:grid-cols-2">
          {CARDS.map((c) => (
            <article
              key={c.key}
              data-zoom-card
              aria-labelledby={`ba-${c.key}`}
              className={cn(
                "flex flex-col gap-5 rounded-[10px] border bg-surface p-5",
                c.key === "after" ? "border-line-strong" : "border-line",
              )}
            >
              <div className="flex items-center justify-between gap-3">
                <h3 id={`ba-${c.key}`} className="text-[16px] font-semibold">
                  {c.title}
                </h3>
                <ProofTag verified={c.verified} />
              </div>
              <div className="flex flex-col gap-2">
                <p className="text-[13px] text-muted">Bot Readability</p>
                <p className="tabular font-mono text-[48px] leading-none font-semibold">{c.score}%</p>
                <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div
                    className={cn("h-full rounded-full", c.key === "after" ? "bg-ok" : "bg-bad")}
                    style={{ width: `${c.score}%` }}
                  />
                </div>
              </div>
              <dl className="flex flex-col divide-y divide-line border-t border-line">
                {BEFORE_AFTER.map((row) => (
                  <div key={row.label} className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="text-[13px] text-muted">{row.label}</dt>
                    <dd className="tabular shrink-0 font-mono text-[14px]">{row[c.key]}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-[13px] text-muted">{c.note}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
