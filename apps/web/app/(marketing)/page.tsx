import Link from "next/link";

export default function Landing() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[960px] flex-col justify-center gap-8 px-5 py-16">
      <p className="text-[14px] font-semibold">Autopilot Core</p>
      <h1 className="max-w-[18ch] text-[48px] leading-[1.05] font-semibold">
        Paste a URL. Get found by Google and AI.
      </h1>
      <p className="max-w-[56ch] text-[16px] text-muted">
        22 agents read your site the way Google, ChatGPT, Claude, Gemini and Perplexity read it, fix what
        stops them, and keep watching so the fixes stick.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link
          href="/sign-in"
          className="touch-target inline-flex h-11 items-center rounded-[8px] bg-accent px-4 text-[14px] font-medium text-accent-ink"
          data-variant="primary"
        >
          Sign in
        </Link>
      </div>
    </main>
  );
}
