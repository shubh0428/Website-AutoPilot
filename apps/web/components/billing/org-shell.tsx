import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { cn } from "@/components/ui/cn";

const TABS = [
  { id: "billing", label: "Billing" },
  { id: "white-label", label: "White label" },
] as const;

/** Frame for workspace level pages (billing, white label): back to the dashboard plus two tabs. */
export function OrgShell({
  orgSlug,
  orgName,
  firstSiteId,
  current,
  children,
}: {
  orgSlug: string;
  orgName: string;
  firstSiteId: string | null;
  current: (typeof TABS)[number]["id"];
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-[1080px] items-center justify-between gap-4 px-4 md:px-6">
          <Link
            href={firstSiteId ? `/${orgSlug}/sites/${firstSiteId}` : "/app"}
            className="touch-target -ml-2 inline-flex h-9 items-center gap-1.5 rounded-[8px] px-2 text-[14px] font-medium hover:bg-surface-2"
          >
            <ChevronLeft aria-hidden className="size-4" strokeWidth={1.75} />
            Back to dashboard
          </Link>
          <p className="truncate text-[13px] text-muted">{orgName}</p>
        </div>
        <nav aria-label="Workspace" className="mx-auto max-w-[1080px] px-4 md:px-6">
          <ul className="-mb-px flex gap-1">
            {TABS.map((t) => (
              <li key={t.id}>
                <Link
                  href={`/${orgSlug}/${t.id}`}
                  aria-current={t.id === current ? "page" : undefined}
                  className={cn(
                    "touch-target inline-flex h-10 items-center border-b-2 px-3 text-[14px] font-medium",
                    t.id === current
                      ? "border-accent text-fg"
                      : "border-transparent text-muted hover:text-fg",
                  )}
                >
                  {t.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="mx-auto max-w-[1080px] px-4 py-8 md:px-6">{children}</main>
    </div>
  );
}
