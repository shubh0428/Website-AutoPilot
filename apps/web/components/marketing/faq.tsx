import { FAQ } from "./content";

/** Questions and answers. Plain, no effect; native details elements work without JavaScript. */
export function Faq() {
  return (
    <section
      id="faq"
      aria-labelledby="faq-heading"
      className="mx-auto grid w-full max-w-[1200px] gap-8 px-5 py-24 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] md:gap-16"
    >
      <h2 id="faq-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
        Questions
      </h2>
      <div className="flex flex-col border-t border-line">
        {FAQ.map((f) => (
          <details key={f.q} className="group border-b border-line">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-[16px] font-medium [&::-webkit-details-marker]:hidden">
              {f.q}
              <span
                aria-hidden
                className="font-mono text-[20px] text-muted transition-transform duration-200 group-open:rotate-45"
              >
                +
              </span>
            </summary>
            <p className="max-w-[62ch] pb-5 text-[16px] text-muted">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
