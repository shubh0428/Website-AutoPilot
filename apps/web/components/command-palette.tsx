"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import * as Dialog from "@radix-ui/react-dialog";
import { Command } from "cmdk";
import { FlaskConical, Pause, Play, ScanSearch, Search } from "lucide-react";
import { AGENTS } from "@autopilot/core/agents";
import { startJob } from "@/app/(app)/[org]/sites/[siteId]/actions";
import { AgentGlyph } from "./agent-glyph";
import { NAV_ITEMS } from "./site-nav";
import { useToast } from "./toast";

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  siteId: string;
  basePath: string;
  canRun: boolean;
  canAdmin: boolean;
  autopilotOn: boolean;
  killSwitch: boolean;
  onSetAutopilot: (on: boolean) => void;
}

const ITEM =
  "touch-target flex h-10 cursor-pointer items-center gap-3 rounded-[8px] px-3 text-[14px] text-fg data-[selected=true]:bg-surface-2 data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50";
const GROUP =
  "px-2 pb-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted";

/** Cmd K: jump to any screen, open any agent, or start a job. Loaded on first use. */
export default function CommandPalette({
  open,
  onOpenChange,
  siteId,
  basePath,
  canRun,
  canAdmin,
  autopilotOn,
  killSwitch,
  onSetAutopilot,
}: CommandPaletteProps) {
  const router = useRouter();
  const toast = useToast();
  const [, startTransition] = useTransition();

  const go = (href: string) => {
    onOpenChange(false);
    router.push(href);
  };

  const run = (jobType: "full_scan" | "demo", done: string) => {
    onOpenChange(false);
    startTransition(async () => {
      const r = await startJob(siteId, jobType);
      toast.show(
        r.ok ? { message: done } : { tone: "error", message: r.error ?? "The job could not be queued." },
      );
    });
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[12vh] left-1/2 z-50 w-[min(600px,calc(100vw-1.5rem))] -translate-x-1/2 overflow-hidden rounded-[10px] border border-line bg-surface shadow-[var(--shadow-pop)] data-[state=open]:animate-[fade-in_150ms_var(--ease-out)]"
        >
          <Dialog.Title className="sr-only">Command menu</Dialog.Title>
          <Command label="Command menu" loop>
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search aria-hidden className="size-4 shrink-0 text-muted" strokeWidth={1.75} />
              <Command.Input
                autoFocus
                placeholder="Jump to a screen, open an agent or run a job"
                className="h-12 min-w-0 flex-1 bg-transparent text-[16px] placeholder:text-muted md:text-[14px]"
                // The global focus ring is unlayered CSS; the open palette itself shows where focus is.
                style={{ outline: "none" }}
              />
              <kbd className="hidden rounded-[6px] border border-line px-1.5 font-mono text-[12px] text-muted sm:block">
                Esc
              </kbd>
            </div>
            <Command.List className="max-h-[min(60vh,440px)] overflow-y-auto overscroll-contain">
              <Command.Empty className="px-4 py-8 text-[14px] text-muted">
                Nothing matches. Try a screen name like Issues, or an agent like Lens.
              </Command.Empty>

              {canRun || canAdmin ? (
                <Command.Group heading="Actions" className={GROUP}>
                  {canRun ? (
                    <>
                      <Command.Item
                        value="Run full scan"
                        disabled={killSwitch}
                        onSelect={() =>
                          run("full_scan", "Full scan queued. Scout starts with the page list.")
                        }
                        className={ITEM}
                      >
                        <ScanSearch aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                        Run full scan
                      </Command.Item>
                      <Command.Item
                        value="Run test job"
                        disabled={killSwitch}
                        onSelect={() => run("demo", "Test job queued. Watch Conductor, Scout and Doctor.")}
                        className={ITEM}
                      >
                        <FlaskConical aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                        Run test job
                      </Command.Item>
                    </>
                  ) : null}
                  {canAdmin ? (
                    <Command.Item
                      value={autopilotOn ? "Pause autopilot" : "Turn autopilot on"}
                      onSelect={() => {
                        onOpenChange(false);
                        onSetAutopilot(!autopilotOn);
                      }}
                      className={ITEM}
                    >
                      {autopilotOn ? (
                        <Pause aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                      ) : (
                        <Play aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                      )}
                      {autopilotOn ? "Pause autopilot" : "Turn autopilot on"}
                    </Command.Item>
                  ) : null}
                </Command.Group>
              ) : null}

              <Command.Group heading="Go to" className={GROUP}>
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Command.Item
                      key={item.label}
                      value={`Go to ${item.label}`}
                      onSelect={() => go(`${basePath}${item.href}`)}
                      className={ITEM}
                    >
                      <Icon aria-hidden className="size-4 text-muted" strokeWidth={1.75} />
                      {item.label}
                    </Command.Item>
                  );
                })}
              </Command.Group>

              <Command.Group heading="Agents" className={GROUP}>
                {AGENTS.map((a) => (
                  <Command.Item
                    key={a.name}
                    value={`Open agent ${a.name} ${a.subtitle}`}
                    onSelect={() => go(`${basePath}/agents?agent=${a.name}`)}
                    className={ITEM}
                  >
                    <AgentGlyph name={a.name} size={16} className="text-muted" />
                    <span>Open agent {a.name}</span>
                    <span className="ml-auto truncate text-[13px] text-muted">{a.subtitle}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
