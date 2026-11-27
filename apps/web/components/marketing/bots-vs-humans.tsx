import { ProofTag } from "@/components/scan/proof-tag";
import { BASELINE } from "./content";

const PROJECTS = ["Harbour Residences", "Palm Court", "The Terraces", "Marina Lofts"];

/** Split view of what people see and what AI crawlers get. Effect: layered parallax ([data-depth]). */
export function BotsVsHumans() {
  return (
    <section
      id="bots"
      data-fx="parallax"
      aria-labelledby="bots-heading"
      className="relative mx-auto w-full max-w-[1200px] px-5 py-24 md:py-32"
    >
      {/* Back layer: a faint grid, moves fastest. */}
      <div
        aria-hidden
        data-depth="0.6"
        className="pointer-events-none absolute inset-x-5 top-10 bottom-10 rounded-[10px] border border-line [background-image:linear-gradient(var(--border)_1px,transparent_1px),linear-gradient(90deg,var(--border)_1px,transparent_1px)] [background-size:48px_48px]"
      />
      <div className="relative flex flex-col gap-12">
        <div className="flex max-w-[640px] flex-col gap-4">
          <h2 id="bots-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
            People see your website. AI crawlers often get a blank page.
          </h2>
          <p className="text-[16px] text-muted">
            Many sites build the page in the browser with JavaScript. People never notice. Google renders it
            later, when it has time. GPTBot, ClaudeBot and PerplexityBot mostly read only what the server
            sends first.
          </p>
        </div>

        <div className="grid gap-6 md:grid-cols-2 md:gap-8">
          {/* What people see. */}
          <figure
            data-depth="0.1"
            className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface"
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <figcaption className="text-[14px] font-semibold">What people see</figcaption>
              <span className="tabular font-mono text-[13px] text-muted">{BASELINE.renderedWords} words</span>
            </div>
            <div aria-hidden className="flex flex-col gap-4 p-5">
              <div className="flex items-center justify-between text-[12px] text-muted">
                <span className="font-semibold text-fg">Property agency</span>
                <span>Projects · Services · Contact</span>
              </div>
              <p className="font-display text-[32px] leading-[1.05]">Featured projects</p>
              <p className="text-[13px] text-muted">
                Boutique property agency. Call us on{" "}
                <mark className="rounded-[4px] bg-warn/15 px-1 font-mono text-[12px] text-warn">
                  ###PHONE###
                </mark>{" "}
                for a private viewing.
              </p>
              <ul className="grid grid-cols-2 gap-3">
                {PROJECTS.map((p) => (
                  <li
                    key={p}
                    className="flex flex-col gap-2 rounded-[8px] border border-line bg-surface-2 p-3"
                  >
                    <span className="h-14 rounded-[6px] bg-bg" />
                    <span className="text-[13px] font-medium">{p}</span>
                    <span className="text-[12px] text-muted">Handover Q4 2027</span>
                  </li>
                ))}
              </ul>
            </div>
          </figure>

          {/* What AI crawlers get. */}
          <figure
            data-depth="-0.1"
            className="flex flex-col overflow-hidden rounded-[10px] border border-line bg-surface md:mt-16"
          >
            <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
              <figcaption className="text-[14px] font-semibold">What AI crawlers get</figcaption>
              <span className="tabular font-mono text-[13px] text-bad">{BASELINE.rawWords} words</span>
            </div>
            <pre className="overflow-x-auto p-5 font-mono text-[13px] leading-[1.7] text-muted">
              <code>
                {`<body>
  <div id="root"></div>
  <noscript>
    You need to enable JavaScript
    to run this app.
  </noscript>
  <!-- the same ${BASELINE.rawWords} words
       on every address -->
</body>`}
              </code>
            </pre>
          </figure>
        </div>

        <div data-depth="0.15" className="flex flex-col gap-4">
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[10px] border border-line bg-line md:grid-cols-4">
            {[
              { v: `${BASELINE.rawWords}`, l: "words in the HTML bots read" },
              { v: `${BASELINE.renderedWords}`, l: "words people see after JavaScript" },
              { v: `${BASELINE.botReadability}%`, l: "Bot Readability" },
              { v: `${BASELINE.renderedH1}`, l: "main headings (H1), even after rendering" },
            ].map((s) => (
              <div key={s.l} className="flex flex-col gap-1 bg-bg p-4">
                <dt className="order-2 text-[13px] text-muted">{s.l}</dt>
                <dd className="tabular order-1 font-mono text-[32px] leading-none font-semibold">{s.v}</dd>
              </div>
            ))}
          </dl>
          <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <ProofTag verified />
            Example: the home page of a property agency, anonymised, measured on {BASELINE.measuredOn}.
          </p>
        </div>
      </div>
    </section>
  );
}
