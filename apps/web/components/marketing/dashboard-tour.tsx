import Image from "next/image";
import { TOUR } from "./content";

/**
 * Real dashboard screens. Effect: focus frame slider ([data-fx="tour"]): on wide screens the slides move
 * through a fixed frame as you scroll; elsewhere it is a native sideways scroller with snap points.
 */
export function DashboardTour() {
  return (
    <section
      id="tour"
      data-fx="tour"
      aria-labelledby="tour-heading"
      className="relative flex min-h-dvh flex-col justify-center gap-10 overflow-x-clip py-24 [--slide-w:84vw] lg:py-12 lg:[--slide-w:min(84vw,800px,max(360px,calc((100dvh-360px)*1.6)))]"
    >
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-4 px-5">
        <h2 id="tour-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
          A look inside the dashboard
        </h2>
        <p className="max-w-[56ch] text-[16px] text-muted">
          Screens from a test site, with sample data. What you see after you connect is the same, with your
          pages, your issues and your answers.
        </p>
      </div>
      <div className="relative">
        {/* The focus frame: fixed in the centre while the slides move through it. */}
        <div
          aria-hidden
          data-tour-frame
          className="pointer-events-none absolute -top-2 left-1/2 z-10 hidden h-[calc(var(--slide-w)*0.625+16px)] w-[calc(var(--slide-w)+16px)] -translate-x-1/2 rounded-[14px] border border-accent/70 md:block"
        />
        <div
          data-tour-scroller
          role="region"
          aria-label="Dashboard screens, scroll sideways"
          tabIndex={0}
          className="snap-x snap-mandatory overflow-x-auto pb-4 [scrollbar-width:thin]"
        >
          <ul data-tour-track className="flex w-max gap-6 px-[calc(50%-var(--slide-w)/2)] md:gap-10">
            {TOUR.map((t, i) => (
              <li
                key={t.src}
                data-tour-slide
                className="flex w-[var(--slide-w)] shrink-0 snap-center flex-col gap-4"
              >
                <div className="relative overflow-hidden rounded-[10px] border border-line bg-surface">
                  <Image
                    src={t.src}
                    alt={t.alt}
                    width={1200}
                    height={750}
                    sizes="(min-width: 1024px) 800px, 84vw"
                    className="block aspect-[16/10] h-auto w-full"
                  />
                  <span aria-hidden data-tour-shade className="absolute inset-0 bg-bg opacity-0" />
                </div>
                <div className="flex max-w-[60ch] flex-col gap-1">
                  <h3 className="text-[16px] font-semibold">
                    <span className="tabular mr-2 font-mono text-[13px] font-normal text-muted">
                      {i + 1} of {TOUR.length}
                    </span>
                    {t.title}
                  </h3>
                  <p className="text-[14px] text-muted">{t.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
