import { STACK } from "./content";

const ROWS = [
  { dir: 1, names: STACK.map((s) => s.name) },
  { dir: -1, names: [...STACK.map((s) => s.name)].reverse() },
];

/** Platform names. Effect: sideways text ([data-marquee-row], decorative). The real list sits below it. */
export function StackMarquee() {
  return (
    <section
      id="stack"
      data-fx="marquee"
      aria-labelledby="stack-heading"
      className="flex flex-col gap-12 overflow-x-clip py-24 md:py-32"
    >
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-5">
        <h2 id="stack-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
          Works with your stack
        </h2>
        <p className="max-w-[56ch] text-[16px] text-muted">
          Fixes go out the way your site already ships. No new platform, no copy of your site to keep in sync.
        </p>
      </div>
      <div aria-hidden className="flex flex-col gap-2">
        {ROWS.map((row) => (
          <div
            key={row.dir}
            data-marquee-row={row.dir}
            className="flex w-max gap-10 font-display text-[48px] leading-[1.1] whitespace-nowrap md:text-[72px]"
          >
            {[...row.names, ...row.names].map((n, i) => (
              <span key={`${n}-${i}`} className={i % 2 ? "text-muted" : "text-fg"}>
                {n}
              </span>
            ))}
          </div>
        ))}
      </div>
      <ul className="mx-auto grid w-full max-w-[1200px] gap-x-8 gap-y-5 px-5 sm:grid-cols-2 lg:grid-cols-4">
        {STACK.map((s) => (
          <li key={s.name} className="flex flex-col gap-1 border-t border-line pt-3">
            <span className="text-[14px] font-semibold">{s.name}</span>
            <span className="text-[14px] text-muted">{s.what}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
