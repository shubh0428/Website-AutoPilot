"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronsUpDown, CreditCard, LogOut, Palette, Plus, Search } from "lucide-react";
import { setAutopilot } from "@/app/(app)/[org]/sites/[siteId]/actions";
import { KillSwitch } from "./kill-switch";
import { NotificationBell, type NotificationItem } from "./notification-bell";
import { useToast } from "./toast";
import { cn } from "./ui/cn";

const CommandPalette = dynamic(() => import("./command-palette"), { ssr: false });

export interface TopBarProps {
  orgSlug: string;
  orgName: string;
  site: { id: string; domain: string; autopilotEnabled: boolean; killSwitch: boolean };
  sites: { id: string; name: string; domain: string }[];
  basePath: string;
  email: string | null;
  canAdmin: boolean;
  canRun: boolean;
  notifications: NotificationItem[];
  /** Agency white label name and logo; defaults to our own. */
  brand: { name: string; logoUrl: string | null };
}

export function TopBar(props: TopBarProps) {
  const { orgSlug, orgName, site, sites, basePath, email, canAdmin, canRun, notifications, brand } = props;
  const router = useRouter();
  const toast = useToast();
  const [autopilotOn, setAutopilotOn] = useState(site.autopilotEnabled);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteLoaded, setPaletteLoaded] = useState(false);
  const [isMac, setIsMac] = useState(true);
  const [, startTransition] = useTransition();

  // A server refresh (other tab, kill switch) is the source of truth again.
  useEffect(() => setAutopilotOn(site.autopilotEnabled), [site.autopilotEnabled]);

  useEffect(() => {
    setIsMac(/mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent));
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPaletteLoaded(true);
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const changeAutopilot = (next: boolean, quiet = false) => {
    const previous = autopilotOn;
    setAutopilotOn(next);
    startTransition(async () => {
      const r = await setAutopilot(site.id, next);
      if (!r.ok) {
        setAutopilotOn(previous);
        toast.show({ tone: "error", message: r.error ?? "Autopilot could not be changed." });
        return;
      }
      router.refresh();
      if (quiet) return;
      toast.show({
        message: next
          ? "Autopilot is on. Agents fix green changes and ask you about the rest."
          : "Autopilot is paused. Agents keep watching but change nothing.",
        undo: () => changeAutopilot(previous, true),
      });
    });
  };

  const openPalette = () => {
    setPaletteLoaded(true);
    setPaletteOpen(true);
  };

  return (
    <>
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-2 gap-y-1 px-4 pt-2 md:px-6">
        <div className="order-1 flex min-w-0 flex-1 items-center gap-1 lg:flex-none">
          <Link
            href="/app"
            className="touch-target hidden h-9 items-center rounded-[8px] px-1 text-[14px] font-semibold sm:inline-flex"
          >
            {brand.logoUrl ? (
              // Agency logos live on any https host, so next/image remote patterns cannot list them.
              <img src={brand.logoUrl} alt={brand.name} className="h-6 w-auto max-w-[140px] object-contain" />
            ) : (
              brand.name
            )}
          </Link>
          <span aria-hidden className="hidden px-0.5 text-muted sm:inline">
            /
          </span>
          <SiteSwitcher
            orgSlug={orgSlug}
            orgName={orgName}
            siteId={site.id}
            sites={sites}
            basePath={basePath}
            canAdmin={canAdmin}
          />
        </div>

        <div className="order-3 flex w-full items-center gap-2 border-t border-line py-1.5 sm:gap-3 lg:order-2 lg:ml-3 lg:w-auto lg:flex-1 lg:border-0 lg:py-0">
          <AutopilotStatus killSwitch={site.killSwitch} on={autopilotOn} />
          {canAdmin ? (
            <div className="ml-auto flex items-center gap-2 lg:ml-4">
              <AutopilotSwitch
                on={autopilotOn}
                disabled={site.killSwitch}
                onChange={(next) => changeAutopilot(next)}
              />
              {site.killSwitch ? null : <KillSwitch siteId={site.id} domain={site.domain} />}
            </div>
          ) : null}
        </div>

        <div className="order-2 flex items-center gap-1 lg:order-3">
          <button
            type="button"
            onClick={openPalette}
            aria-keyshortcuts="Meta+K Control+K"
            className="touch-target inline-flex h-9 items-center gap-2 rounded-[8px] px-2 text-[13px] text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg xl:w-64 xl:border xl:border-line xl:bg-surface xl:px-3"
          >
            <Search aria-hidden className="size-[18px] xl:size-4" strokeWidth={1.75} />
            <span className="sr-only xl:not-sr-only xl:flex-1 xl:text-left">Search or run a command</span>
            <kbd className="hidden rounded-[6px] border border-line px-1.5 font-mono text-[12px] xl:inline">
              {isMac ? "⌘K" : "Ctrl K"}
            </kbd>
          </button>
          <NotificationBell siteId={site.id} items={notifications} />
          <form action="/auth/sign-out" method="post" className="flex items-center">
            <button
              type="submit"
              title={email ? `Signed in as ${email}` : undefined}
              className="touch-target inline-flex h-9 items-center gap-2 rounded-[8px] px-2 text-[13px] text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-fg"
            >
              <LogOut aria-hidden className="size-[18px] 2xl:hidden" strokeWidth={1.75} />
              <span className="sr-only 2xl:not-sr-only">Sign out</span>
            </button>
          </form>
        </div>
      </div>

      {paletteLoaded ? (
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          siteId={site.id}
          basePath={basePath}
          canRun={canRun}
          canAdmin={canAdmin}
          autopilotOn={autopilotOn}
          killSwitch={site.killSwitch}
          onSetAutopilot={(next) => changeAutopilot(next)}
        />
      ) : null}
    </>
  );
}

function AutopilotStatus({ killSwitch, on }: { killSwitch: boolean; on: boolean }) {
  const label = killSwitch ? "Paused" : on ? "Autopilot on" : "Autopilot off";
  return (
    <p className="flex items-center gap-2 text-[13px] font-medium whitespace-nowrap" aria-live="polite">
      <span className="relative inline-flex size-2" aria-hidden>
        {on && !killSwitch ? <span className="live-ping absolute inset-0 rounded-full bg-accent" /> : null}
        <span
          className={cn(
            "relative size-2 rounded-full",
            killSwitch ? "bg-bad" : on ? "bg-accent" : "border border-muted",
          )}
        />
      </span>
      <span className={killSwitch ? "text-bad" : on ? "text-fg" : "text-muted"}>{label}</span>
    </p>
  );
}

function AutopilotSwitch({
  on,
  disabled,
  onChange,
}: {
  on: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="text-[13px] text-muted">
        Autopilot
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={on}
        disabled={disabled}
        title={disabled ? "Turn the agents back on first" : undefined}
        onClick={() => onChange(!on)}
        className="touch-target group inline-flex h-9 items-center rounded-[8px] px-1 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span
          aria-hidden
          className={cn(
            "relative h-5 w-9 rounded-full border transition-colors duration-200",
            on ? "border-accent bg-accent" : "border-line-strong bg-surface-2",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 left-0.5 size-3.5 rounded-full transition-transform duration-200 ease-[var(--ease-out)]",
              on ? "translate-x-4 bg-accent-ink" : "bg-muted",
            )}
          />
        </span>
      </button>
    </div>
  );
}

function SiteSwitcher({
  orgSlug,
  orgName,
  siteId,
  sites,
  basePath,
  canAdmin,
}: {
  orgSlug: string;
  orgName: string;
  siteId: string;
  sites: { id: string; name: string; domain: string }[];
  basePath: string;
  canAdmin: boolean;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const current = sites.find((s) => s.id === siteId);
  const rest = pathname.startsWith(basePath) ? pathname.slice(basePath.length) : "";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative min-w-0">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Site: ${current?.domain ?? "unknown"}. Switch site`}
        onClick={() => setOpen((o) => !o)}
        className="touch-target inline-flex h-9 max-w-full items-center gap-2 rounded-[8px] px-2 text-[14px] font-medium hover:bg-surface-2"
      >
        <span className="truncate">{current?.domain ?? "Site"}</span>
        <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.75} />
      </button>
      {open ? (
        <div
          id={menuId}
          role="region"
          aria-label="Switch site"
          className="absolute top-full left-0 z-40 mt-2 w-[min(320px,calc(100vw-2rem))] rounded-[10px] border border-line bg-surface p-1 shadow-[var(--shadow-pop)]"
        >
          <p className="truncate px-3 pt-2 pb-1 text-[12px] text-muted">{orgName}</p>
          <ul>
            {sites.map((s) => (
              <li key={s.id}>
                <Link
                  href={`/${orgSlug}/sites/${s.id}${s.id === siteId ? rest : rest.split("/").slice(0, 2).join("/")}`}
                  aria-current={s.id === siteId ? "true" : undefined}
                  onClick={() => setOpen(false)}
                  className="flex min-h-11 items-center gap-3 rounded-[8px] px-3 py-2 hover:bg-surface-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{s.domain}</span>
                    {s.name !== s.domain ? (
                      <span className="block truncate text-[12px] text-muted">{s.name}</span>
                    ) : null}
                  </span>
                  {s.id === siteId ? (
                    <Check aria-hidden className="size-4 text-accent" strokeWidth={2} />
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-1 border-t border-line pt-1">
            <Link
              href="/onboarding"
              className="flex min-h-11 items-center gap-3 rounded-[8px] px-3 py-2 text-[14px] text-muted hover:bg-surface-2 hover:text-fg"
            >
              <Plus aria-hidden className="size-4" strokeWidth={1.75} />
              Add a site
            </Link>
            {canAdmin ? (
              <>
                <Link
                  href={`/${orgSlug}/billing`}
                  className="flex min-h-11 items-center gap-3 rounded-[8px] px-3 py-2 text-[14px] text-muted hover:bg-surface-2 hover:text-fg"
                >
                  <CreditCard aria-hidden className="size-4" strokeWidth={1.75} />
                  Plan and billing
                </Link>
                <Link
                  href={`/${orgSlug}/white-label`}
                  className="flex min-h-11 items-center gap-3 rounded-[8px] px-3 py-2 text-[14px] text-muted hover:bg-surface-2 hover:text-fg"
                >
                  <Palette aria-hidden className="size-4" strokeWidth={1.75} />
                  White label
                </Link>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
