import Link from "next/link";
import { PLANS, PRICES_CONFIRMED } from "@/lib/billing";

const fmt = (n: number) => n.toLocaleString("en-GB");

/** Plans from lib/billing.ts. Plain, no effect. */
export function Pricing() {
  return (
    <section
      id="pricing"
      aria-labelledby="pricing-heading"
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 px-5 py-24"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="pricing-heading" className="font-display text-[32px] leading-[1.1] md:text-[48px]">
            Pricing
          </h2>
          {PRICES_CONFIRMED ? null : (
            <span className="inline-flex h-6 items-center rounded-full border border-warn/60 px-2 text-[12px] font-medium text-warn">
              Prices to be confirmed
            </span>
          )}
        </div>
        <p className="max-w-[60ch] text-[16px] text-muted">
          {PRICES_CONFIRMED
            ? "Prices in euros per site per month, before VAT."
            : "These prices and limits are placeholders until we announce final pricing. Prices in euros per site per month, before VAT."}{" "}
          The free scan costs nothing and needs no account.
        </p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {PLANS.map((p) => (
          <li key={p.id} className="flex flex-col gap-4 rounded-[10px] border border-line bg-surface p-5">
            <div className="flex flex-col gap-1">
              <h3 className="text-[16px] font-semibold">{p.name}</h3>
              <p className="text-[14px] text-muted">{p.summary}</p>
            </div>
            <p>
              <span className="tabular text-[32px] leading-none font-semibold">
                €{fmt(p.eurPerSiteMonth)}
              </span>
              <span className="text-[13px] text-muted"> per site a month</span>
            </p>
            <ul className="flex flex-col gap-1.5 border-t border-line pt-4 text-[14px]">
              <li className="tabular">Up to {fmt(p.pagesPerSite)} pages per site</li>
              <li className="tabular">
                {p.languagesPerSite} {p.languagesPerSite === 1 ? "language" : "languages"} and{" "}
                {p.promptPanelsPerSite} AI prompt {p.promptPanelsPerSite === 1 ? "panel" : "panels"}
              </li>
              <li className="tabular text-muted">
                {p.maxSites === null
                  ? "Any number of sites"
                  : `Up to ${p.maxSites} ${p.maxSites === 1 ? "site" : "sites"}`}
                {p.whiteLabel ? ", white label reports and dashboard" : ""}
              </li>
            </ul>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/scan"
          data-variant="primary"
          className="touch-target inline-flex h-11 items-center rounded-[8px] bg-accent px-5 text-[15px] font-medium text-accent-ink hover:brightness-110"
        >
          Start with a free scan
        </Link>
        <Link
          href="/sign-in"
          data-variant="ghost"
          className="touch-target inline-flex h-11 items-center rounded-[8px] px-4 text-[15px] font-medium hover:bg-surface-2"
        >
          Sign in
        </Link>
      </div>
    </section>
  );
}
