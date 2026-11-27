import Link from "next/link";
import { ScanForm } from "@/components/scan/scan-form";

export default function Landing() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-[960px] flex-col justify-center gap-8 px-5 py-16">
      <div className="flex items-center justify-between gap-4">
        <p className="text-[14px] font-semibold">Autopilot Core</p>
        <Link
          href="/sign-in"
          data-variant="ghost"
          className="touch-target inline-flex h-9 items-center rounded-[8px] px-3 text-[14px] font-medium hover:bg-surface-2"
        >
          Sign in
        </Link>
      </div>
      <h1 className="max-w-[18ch] text-[48px] leading-[1.05] font-semibold">
        Paste a URL. Get found by Google and AI.
      </h1>
      <p className="max-w-[56ch] text-[16px] text-muted">
        22 agents read your site the way Google, ChatGPT, Claude, Gemini and Perplexity read it, fix what
        stops them, and keep watching so the fixes stick. Start with a free scan.
      </p>
      <ScanForm />
    </main>
  );
}
