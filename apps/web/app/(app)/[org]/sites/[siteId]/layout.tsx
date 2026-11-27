import Link from "next/link";
import { requireSite } from "@/lib/auth";
import { SiteNav } from "@/components/site-nav";

export default async function SiteLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ org: string; siteId: string }>;
}) {
  const { org, siteId } = await params;
  const ctx = await requireSite(org, siteId);
  const basePath = `/${org}/sites/${siteId}`;
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-6">
          <Link href="/app" className="touch-target inline-flex h-8 items-center text-[14px] font-semibold">
            Autopilot Core
          </Link>
          <span aria-hidden className="text-muted">
            /
          </span>
          <span className="truncate text-[14px]">{ctx.org.name}</span>
          <span aria-hidden className="text-muted">
            /
          </span>
          <span className="truncate text-[14px] font-medium">{ctx.site.domain}</span>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden text-[13px] text-muted sm:inline">{ctx.email}</span>
            <form action="/auth/sign-out" method="post">
              <button
                type="submit"
                className="touch-target h-8 rounded-[8px] px-2 text-[13px] text-muted hover:bg-surface-2 hover:text-fg"
              >
                Sign out
              </button>
            </form>
          </div>
          <div className="w-full">
            <SiteNav basePath={basePath} />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1600px] px-4 py-6 md:px-6">{children}</main>
    </div>
  );
}
