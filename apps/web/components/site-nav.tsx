"use client";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BookCheck,
  Bot,
  CalendarDays,
  CircleAlert,
  CircleCheckBig,
  FileText,
  GitPullRequest,
  House,
  MessagesSquare,
  Palette,
  Plug,
  Settings,
} from "lucide-react";
import { cn } from "./ui/cn";

/** Every screen under a site, in nav order. The command palette reuses this list. */
export const NAV_ITEMS = [
  { href: "", label: "Home", icon: House },
  { href: "/agents", label: "Agents", icon: Bot },
  { href: "/issues", label: "Issues", icon: CircleAlert },
  { href: "/approvals", label: "Approvals", icon: CircleCheckBig },
  { href: "/ai-answers", label: "AI answers", icon: MessagesSquare },
  { href: "/changes", label: "Changes", icon: GitPullRequest },
  { href: "/facts", label: "Facts", icon: BookCheck },
  { href: "/content", label: "Content", icon: CalendarDays },
  { href: "/design", label: "Design", icon: Palette },
  { href: "/connections", label: "Connections", icon: Plug },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

export function SiteNav({
  basePath,
  pendingApprovals,
  designEnabled,
}: {
  basePath: string;
  pendingApprovals: number;
  /** The Design tab is switched on per site, so it only shows where it is switched on. */
  designEnabled: boolean;
}) {
  const pathname = usePathname();
  const activeRef = useRef<HTMLAnchorElement>(null);

  // On narrow screens the nav scrolls sideways: keep the current screen in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  return (
    <nav aria-label="Site" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] md:-mx-6 md:px-6">
      <ul className="flex gap-1">
        {NAV_ITEMS.filter((item) => item.href !== "/design" || designEnabled).map((item) => {
          const href = `${basePath}${item.href}`;
          const active = item.href === "" ? pathname === basePath : pathname.startsWith(href);
          const Icon = item.icon;
          const badge = item.href === "/approvals" && pendingApprovals > 0 ? pendingApprovals : null;
          return (
            <li key={item.label} className="shrink-0">
              <Link
                ref={active ? activeRef : undefined}
                // Every screen is rendered per request, so prefetching 11 links on load only adds main thread work.
                prefetch={false}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "touch-target relative inline-flex h-10 items-center gap-2 rounded-[8px] px-3 text-[13px] font-medium transition-colors duration-150",
                  active ? "text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <Icon aria-hidden className="size-4" strokeWidth={1.75} />
                {item.label}
                {badge ? (
                  <span className="tabular grid h-5 min-w-5 place-items-center rounded-full bg-warn/15 px-1.5 font-mono text-[12px] text-warn">
                    {badge}
                    <span className="sr-only"> waiting</span>
                  </span>
                ) : null}
                {active ? (
                  <span aria-hidden className="absolute inset-x-3 -bottom-px h-0.5 rounded-full bg-accent" />
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
