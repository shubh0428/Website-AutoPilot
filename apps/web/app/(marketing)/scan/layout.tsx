import Link from "next/link";

export default function ScanLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-[1080px] items-center justify-between gap-4 px-5">
          <Link href="/" className="touch-target inline-flex h-8 items-center text-[14px] font-semibold">
            Autopilot Core
          </Link>
          <Link
            href="/sign-in"
            data-variant="ghost"
            className="touch-target inline-flex h-9 items-center rounded-[8px] px-3 text-[14px] font-medium hover:bg-surface-2"
          >
            Sign in
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1080px] flex-1 px-5 py-10 md:py-14">{children}</main>
    </div>
  );
}
