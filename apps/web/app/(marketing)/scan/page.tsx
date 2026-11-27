import type { Metadata } from "next";
import { Bot, FileSearch, ShieldCheck, Sparkles } from "lucide-react";
import { FREE_SCAN } from "@autopilot/core";
import { ScanForm } from "@/components/scan/scan-form";

export const metadata: Metadata = {
  title: "Free website scan",
  description:
    "See what Google and AI assistants can read on your website, and what stops them. Free, in about 2 minutes.",
};

const CHECKS = [
  {
    icon: Bot,
    text: "Whether Googlebot and GPTBot can read your key pages, compared with what people see",
  },
  {
    icon: FileSearch,
    text: `Up to ${FREE_SCAN.maxPages} pages for broken links, "not found" pages, missing titles, headings and image text`,
  },
  {
    icon: ShieldCheck,
    text: "Private pages, like admin logins, that your sitemap or files show to the world",
  },
  {
    icon: Sparkles,
    text: "What an AI assistant says when asked about businesses like yours, when that check is switched on",
  },
];

export default function ScanPage() {
  return (
    <div className="flex max-w-[720px] flex-col gap-10">
      <div className="flex flex-col gap-4">
        <h1 className="text-[32px] leading-[1.1] font-semibold md:text-[48px]">
          See your website the way Google and AI see it
        </h1>
        <p className="max-w-[56ch] text-[16px] text-muted">
          Paste your address. Four agents read your public pages, compare them with what bots receive, and
          list what stops you from being found.
        </p>
      </div>
      <ScanForm autoFocus />
      <section aria-labelledby="checks-heading" className="flex flex-col gap-4">
        <h2 id="checks-heading" className="text-[20px] leading-7 font-semibold">
          What we check
        </h2>
        <ul className="flex flex-col gap-3">
          {CHECKS.map(({ icon: Icon, text }) => (
            <li key={text} className="flex gap-3 text-[16px]">
              <Icon aria-hidden className="mt-1 size-5 shrink-0 text-muted" strokeWidth={1.75} />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <p className="text-[14px] text-muted">
          It takes about 2 minutes. We only read public pages, the same ones any visitor can open. We never
          log in, fill in forms or open private pages; when we find one, we only report that it is exposed.
        </p>
      </section>
    </div>
  );
}
