"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Home } from "lucide-react";
import { cn } from "./ui/cn";

export const NAV_ITEMS = [
  { href: "", label: "Home", icon: Home },
  { href: "/agents", label: "Agents", icon: Bot },
] as const;

export function SiteNav({ basePath }: { basePath: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Site" className="-mx-1 flex gap-1 overflow-x-auto px-1">
      {NAV_ITEMS.map((item) => {
        const href = `${basePath}${item.href}`;
        const active = item.href === "" ? pathname === basePath : pathname.startsWith(href);
        const Icon = item.icon;
        return (
          <Link
            key={item.label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "touch-target inline-flex h-9 shrink-0 items-center gap-2 rounded-[8px] px-3 text-[13px] font-medium transition-colors",
              active ? "bg-surface-2 text-fg" : "text-muted hover:text-fg",
            )}
          >
            <Icon aria-hidden className="size-4" strokeWidth={1.75} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
