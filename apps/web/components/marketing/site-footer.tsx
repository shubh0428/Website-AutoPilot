import Link from "next/link";

const LINK_CLASS =
  "touch-target inline-flex h-9 items-center rounded-[8px] px-3 text-[14px] text-muted hover:bg-surface-2 hover:text-fg";

/** Footer. Plain, no effect. */
export function SiteFooter() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-5 py-10 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-col gap-1">
          <p className="text-[14px] font-semibold">Autopilot Core</p>
          <p className="text-[13px] text-muted">
            22 agents that get your site found by Google and AI, and keep it that way.
          </p>
        </div>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-1">
            <li>
              <Link href="/scan" className={LINK_CLASS}>
                Free scan
              </Link>
            </li>
            {/* In-page links stay plain anchors so Lenis can scroll to them smoothly. */}
            <li>
              <a href="#pricing" className={LINK_CLASS}>
                Pricing
              </a>
            </li>
            <li>
              <a href="#faq" className={LINK_CLASS}>
                Questions
              </a>
            </li>
            <li>
              <Link href="/sign-in" className={LINK_CLASS}>
                Sign in
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
