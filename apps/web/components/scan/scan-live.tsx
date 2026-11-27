"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AGENT_BY_NAME, LAYER_BY_ID } from "@autopilot/core/agents";
import { FREE_SCAN, scanChannel, type ScanBroadcast } from "@autopilot/core/scan";
import { AgentGlyph } from "@/components/agent-glyph";
import { StatePill } from "@/components/state-pill";
import { cn } from "@/components/ui/cn";
import { toMs } from "@/lib/format";
import { supabaseBrowser } from "@/lib/supabase/client";

type ScanAgent = ScanBroadcast["agent"];
type CardState = Pick<ScanBroadcast, "state" | "messagePlain" | "progress">;

const AGENTS: { name: ScanAgent; job: string }[] = [
  { name: "Scout", job: `Finds up to ${FREE_SCAN.maxPages} pages from your sitemap and links` },
  { name: "Lens", job: "Reads your key pages as people, Googlebot and GPTBot see them" },
  { name: "Oracle", job: "Asks AI assistants about your business" },
  { name: "Doctor", job: "Checks your pages for known problems" },
];
const STATES: Record<ScanBroadcast["state"], true> = {
  queued: true,
  working: true,
  done: true,
  blocked: true,
  error: true,
};
const POLL_MS = 5000;
const WAITING = "Waiting to start";

function isScanBroadcast(p: unknown): p is ScanBroadcast {
  if (!p || typeof p !== "object") return false;
  const v = p as Record<string, unknown>;
  return (
    AGENTS.some((a) => a.name === v.agent) &&
    typeof v.state === "string" &&
    v.state in STATES &&
    typeof v.messagePlain === "string"
  );
}

/** Live view of a running free scan: Broadcast for the 4 agent cards, polling as the fallback. */
export function ScanLive({ id, status, createdAt }: { id: string; status: string; createdAt: string }) {
  const router = useRouter();
  const [cards, setCards] = useState<Record<ScanAgent, CardState>>(() => {
    const initial = {} as Record<ScanAgent, CardState>;
    for (const a of AGENTS) initial[a.name] = { state: "queued", messagePlain: WAITING };
    return initial;
  });
  const [runStatus, setRunStatus] = useState(status);
  const [live, setLive] = useState<"connecting" | "live" | "offline">("connecting");
  const [now, setNow] = useState(() => Date.now());

  // Realtime Broadcast on the scan's own public channel (DECISIONS D11).
  useEffect(() => {
    const sb = supabaseBrowser();
    const channel = sb
      .channel(scanChannel(id))
      .on("broadcast", { event: "agent" }, ({ payload }) => {
        if (!isScanBroadcast(payload)) return;
        setRunStatus((s) => (s === "queued" ? "running" : s));
        setCards((prev) => ({
          ...prev,
          [payload.agent]: {
            state: payload.state,
            messagePlain: payload.messagePlain,
            progress: payload.progress,
          },
        }));
      })
      .on("broadcast", { event: "done" }, () => router.refresh())
      .subscribe((s) =>
        setLive(
          s === "SUBSCRIBED"
            ? "live"
            : s === "TIMED_OUT" || s === "CHANNEL_ERROR" || s === "CLOSED"
              ? "offline"
              : "connecting",
        ),
      );
    return () => void sb.removeChannel(channel);
  }, [id, router]);

  // Fallback: poll the status every 5 s; the server renders the result once the scan has finished.
  useEffect(() => {
    let stopped = false;
    const timer = setInterval(async () => {
      const res = await fetch(`/api/scan/${id}`, { cache: "no-store" }).catch(() => null);
      if (!res?.ok || stopped) return;
      const data = (await res.json()) as { status?: string };
      if (!data.status) return;
      setRunStatus(data.status);
      if (data.status === "succeeded" || data.status === "failed") router.refresh();
    }, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [id, router]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const elapsedS = Math.max(0, Math.round((now - toMs(createdAt)) / 1000));
  const elapsed = elapsedS < 60 ? `${elapsedS}s` : `${Math.floor(elapsedS / 60)}m ${elapsedS % 60}s`;
  const latest = AGENTS.map((a) => cards[a.name]).find((c) => c.state === "working");

  return (
    <section aria-labelledby="scan-live-heading" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="scan-live-heading" className="text-[20px] leading-7 font-semibold">
          {runStatus === "queued" ? "Waiting for a free agent" : "The agents are reading your site"}
        </h2>
        <p className="flex items-center gap-2 text-[13px] text-muted">
          <span aria-hidden className="relative flex size-2">
            {live === "live" ? <span className="live-ping absolute inset-0 rounded-full bg-accent" /> : null}
            <span
              className={cn("relative size-2 rounded-full", live === "live" ? "bg-accent" : "bg-muted")}
            />
          </span>
          <span>
            {live === "live" ? "Live" : "Checking every 5 seconds"},{" "}
            <span className="tabular font-mono" suppressHydrationWarning>
              {elapsed}
            </span>{" "}
            so far
          </span>
        </p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {AGENTS.map(({ name, job }) => {
          const card = cards[name];
          const working = card.state === "working";
          return (
            <li
              key={name}
              data-agent={name}
              data-state={card.state}
              className="flex flex-col gap-3 rounded-[10px] border border-line bg-surface p-4"
              style={{ borderTopColor: LAYER_BY_ID[AGENT_BY_NAME[name].layer].color, borderTopWidth: 2 }}
            >
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    "grid size-9 shrink-0 place-items-center rounded-[8px] border border-line bg-surface-2",
                    working ? "text-accent" : "text-fg",
                  )}
                >
                  <AgentGlyph name={name} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] leading-5 font-semibold">{name}</span>
                  <span className="block text-[13px] leading-5 text-muted">{job}</span>
                </span>
                <StatePill state={card.state} />
              </div>
              <p
                key={card.messagePlain}
                title={card.messagePlain}
                className={cn(
                  "truncate text-[13px] leading-5",
                  card.messagePlain !== WAITING && "type-on",
                  card.state === "queued" ? "text-muted" : "text-fg",
                )}
              >
                {card.messagePlain}
              </p>
              <div aria-hidden className="relative h-1 overflow-hidden rounded-full bg-surface-2">
                {working && card.progress != null ? (
                  <span
                    className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-200 ease-[var(--ease-out)]"
                    style={{ width: `${Math.round(Math.min(1, Math.max(0, card.progress)) * 100)}%` }}
                  />
                ) : working ? (
                  <span className="shimmer absolute inset-y-0 w-1/3 rounded-full bg-accent/70" />
                ) : card.state === "done" ? (
                  <span className="absolute inset-0 rounded-full bg-accent/50" />
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <p aria-live="polite" className="sr-only">
        {latest?.messagePlain ?? ""}
      </p>
      <p className="text-[13px] text-muted">
        Most scans finish in about 2 minutes. You can leave this page open; the results appear here on their
        own.
      </p>
    </section>
  );
}
