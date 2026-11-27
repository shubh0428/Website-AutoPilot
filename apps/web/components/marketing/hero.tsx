import Link from "next/link";
import { ScanForm } from "@/components/scan/scan-form";

const NAV = [
  { href: "#loop", label: "How it works" },
  { href: "#agents", label: "Agents" },
  { href: "#pricing", label: "Pricing" },
];

const LINES = [
  "Most websites look fine to people and nearly empty to the bots that decide who gets found.",
  "22 agents read your site the way Google, ChatGPT, Claude, Gemini and Perplexity read it.",
  "They fix what stops them, and keep watching so the fixes stick.",
];

/** Hero: pinned heading with a line by line reveal (scroll-effects.ts). Complete without JavaScript. */
export function Hero() {
  return (
    <section data-fx="hero" aria-labelledby="hero-heading" className="flex min-h-dvh flex-col">
      <nav
        aria-label="Main"
        className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-4 px-5"
      >
        <Link href="/" className="touch-target inline-flex h-9 items-center text-[14px] font-semibold">
          Autopilot Core
        </Link>
        <div className="flex items-center gap-1">
          {NAV.map((n) => (
            <a
              key={n.href}
              href={n.href}
              className="hidden h-9 items-center rounded-[8px] px-3 text-[14px] text-muted hover:text-fg md:inline-flex"
            >
              {n.label}
            </a>
          ))}
          <Link
            href="/sign-in"
            data-variant="ghost"
            className="touch-target inline-flex h-9 items-center rounded-[8px] px-3 text-[14px] font-medium hover:bg-surface-2"
          >
            Sign in
          </Link>
        </div>
      </nav>

      <div className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center gap-10 px-5 pt-6 pb-16 md:gap-14">
        <h1
          id="hero-heading"
          data-fx-heading
          className="font-display text-[48px] leading-[1.02] font-normal md:text-[72px]"
        >
          <span className="mkt-rise block">Paste a URL.</span>{" "}
          <span className="mkt-rise block [animation-delay:120ms]">Get found by Google and AI.</span>
        </h1>
        <div className="grid gap-10 md:grid-cols-[minmax(0,1fr)_minmax(0,520px)] md:items-end md:gap-16">
          <div className="flex max-w-[46ch] flex-col gap-3">
            {LINES.map((line) => (
              <p key={line} data-fx-line className="text-[16px] leading-[1.5] text-fg md:text-[20px]">
                {line}
              </p>
            ))}
          </div>
          <ScanForm />
        </div>
      </div>
    </section>
  );
}
