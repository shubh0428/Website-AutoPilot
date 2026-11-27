"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Activity, Play } from "lucide-react";
import { AGENTS, LAYERS, type AgentName } from "@autopilot/core";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabaseBrowser } from "@/lib/supabase/client";
import { toMs } from "@/lib/format";
import type { AgentEventRow, AgentStatusRow } from "@/lib/rows";
import { AgentCard } from "./agent-card";
import { AgentDrawer } from "./agent-drawer";
import { ActivityStream } from "./activity-stream";
import { PipelineStrip } from "./pipeline-strip";
import type { DisplayState } from "./state-pill";
import { Button } from "./ui/button";
import { useToast } from "./toast";
import { cn } from "./ui/cn";

const DONE_FLASH_MS = 6000;
const FLUSH_MS = 250;
const MAX_EVENTS = 200;

interface Beam {
  id: string;
  from: AgentName;
  to: AgentName;
}

export interface AgentFloorProps {
  siteId: string;
  basePath: string; // /[org]/sites/[siteId]
  initialStatus: AgentStatusRow[];
  initialEvents: AgentEventRow[];
  spark: Partial<Record<AgentName, number[]>>;
  usage: Partial<Record<AgentName, { model: string | null; tokens: number; costUsd: number }>>;
  isAdmin: boolean;
  canRun: boolean;
  killSwitch: boolean;
  startJob: (siteId: string, jobType: string) => Promise<{ ok: boolean; error?: string }>;
}

export function AgentFloor(props: AgentFloorProps) {
  const {
    siteId,
    basePath,
    initialStatus,
    initialEvents,
    spark,
    usage,
    isAdmin,
    canRun,
    killSwitch,
    startJob,
  } = props;
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const reduceMotion = useReducedMotion();
  const toast = useToast();

  const [statuses, setStatuses] = useState<Record<string, AgentStatusRow>>(() =>
    Object.fromEntries(initialStatus.map((s) => [s.agent, s])),
  );
  const [events, setEvents] = useState<AgentEventRow[]>(initialEvents);
  const [doneUntil, setDoneUntil] = useState<Record<string, number>>({});
  const [beams, setBeams] = useState<Beam[]>([]);
  const [live, setLive] = useState<"connecting" | "live" | "offline">("connecting");
  const [streamOpen, setStreamOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [now, setNow] = useState(() => Date.now());

  const containerRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const buffer = useRef<{ status: AgentStatusRow[]; events: AgentEventRow[] }>({ status: [], events: [] });
  const seenEvents = useRef(new Set(initialEvents.map((e) => e.id)));

  // Realtime: agent_status and agent_events for this site, batched every 250 ms.
  useEffect(() => {
    const sb = supabaseBrowser();
    let resyncTimer: ReturnType<typeof setTimeout> | undefined;
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    void (async () => {
      // Realtime must join with the user's JWT, otherwise RLS hides every row from this channel.
      const { data: auth } = await sb.auth.getSession();
      if (auth.session) await sb.realtime.setAuth(auth.session.access_token);
      if (cancelled) return;
      channel = sb
        .channel(`floor:${siteId}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "agent_status", filter: `site_id=eq.${siteId}` },
          (p) => {
            if (p.new && "agent" in p.new) buffer.current.status.push(p.new as AgentStatusRow);
          },
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "agent_events", filter: `site_id=eq.${siteId}` },
          (p) => buffer.current.events.push(p.new as AgentEventRow),
        )
        .subscribe((s) => {
          setLive(
            s === "SUBSCRIBED" ? "live" : s === "CLOSED" || s === "CHANNEL_ERROR" ? "offline" : "connecting",
          );
          if (s !== "SUBSCRIBED") return;
          // The server starts streaming shortly after SUBSCRIBED; refetch so nothing in the gap is lost.
          const resync = async () => {
            const [{ data: st }, { data: ev }] = await Promise.all([
              sb.from("agent_status").select("*").eq("site_id", siteId),
              sb
                .from("agent_events")
                .select("*")
                .eq("site_id", siteId)
                .order("created_at", { ascending: false })
                .limit(50),
            ]);
            if (st) buffer.current.status.push(...(st as AgentStatusRow[]));
            if (ev) buffer.current.events.push(...(ev as AgentEventRow[]));
          };
          void resync();
          resyncTimer = setTimeout(() => void resync(), 2000);
        });
    })();

    const timer = setInterval(() => {
      const { status, events: evs } = buffer.current;
      if (!status.length && !evs.length) return;
      buffer.current = { status: [], events: [] };
      if (status.length) {
        setStatuses((prev) => {
          const next = { ...prev };
          for (const s of status) {
            const cur = next[s.agent];
            // Never let an older snapshot overwrite a newer live update.
            if (!cur || toMs(s.last_event_at) >= toMs(cur.last_event_at)) next[s.agent] = s;
          }
          return next;
        });
      }
      const fresh = evs.filter((e) => !seenEvents.current.has(e.id));
      if (!fresh.length) return;
      for (const e of fresh) seenEvents.current.add(e.id);
      setEvents((prev) =>
        [...fresh, ...prev].sort((a, b) => toMs(b.created_at) - toMs(a.created_at)).slice(0, MAX_EVENTS),
      );
      const done: Record<string, number> = {};
      const newBeams: Beam[] = [];
      const recent = Date.now() - 10_000;
      for (const e of fresh) {
        if (toMs(e.created_at) < recent) continue; // replayed history: no effects
        if (e.kind === "status" && e.payload?.phase === "done") done[e.agent] = Date.now() + DONE_FLASH_MS;
        const h = e.payload?.handoff as { from?: AgentName; to?: AgentName } | undefined;
        if (h?.from && h?.to) newBeams.push({ id: e.id, from: h.from, to: h.to });
      }
      if (Object.keys(done).length) setDoneUntil((p) => ({ ...p, ...done }));
      if (newBeams.length) setBeams((p) => [...p, ...newBeams]);
    }, FLUSH_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      clearTimeout(resyncTimer);
      if (channel) void sb.removeChannel(channel);
    };
  }, [siteId]);

  // Clock for the done flash and relative times.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const displayState = useCallback(
    (agent: AgentName): DisplayState => {
      const s = statuses[agent];
      if (!s) return "idle";
      if (s.state === "idle" && (doneUntil[agent] ?? 0) > now) return "done";
      return s.state;
    },
    [statuses, doneUntil, now],
  );

  const selected = search.get("agent") as AgentName | null;
  const setSelected = (agent: AgentName | null) => {
    const q = new URLSearchParams(search.toString());
    if (agent) q.set("agent", agent);
    else q.delete("agent");
    router.replace(`${pathname}${q.size ? `?${q}` : ""}`, { scroll: false });
  };

  const recentByAgent = useMemo(() => {
    const m = new Map<string, AgentEventRow[]>();
    for (const e of events) {
      const list = m.get(e.agent) ?? [];
      if (list.length < 3) list.push(e);
      m.set(e.agent, list);
    }
    return m;
  }, [events]);

  const activeCount = AGENTS.filter((a) =>
    ["working", "thinking", "queued"].includes(displayState(a.name)),
  ).length;

  // Mobile: one list sorted by most recent activity.
  const byActivity = useMemo(
    () =>
      [...AGENTS].sort(
        (a, b) => toMs(statuses[b.name]?.last_event_at) - toMs(statuses[a.name]?.last_event_at),
      ),
    [statuses],
  );

  const runTest = () =>
    startTransition(async () => {
      const r = await startJob(siteId, "demo");
      if (!r.ok) toast.show({ tone: "error", message: r.error ?? "Could not start the test job." });
      else toast.show({ message: "Test job queued. Watch Conductor, Scout and Doctor." });
    });

  const card = (name: AgentName, trackPosition = false) => {
    const meta = AGENTS.find((a) => a.name === name)!;
    return (
      <AgentCard
        key={name}
        ref={
          trackPosition
            ? (el) => {
                if (el) cardRefs.current.set(name, el);
                else cardRefs.current.delete(name);
              }
            : undefined
        }
        meta={meta}
        status={statuses[name]}
        displayState={displayState(name)}
        recent={recentByAgent.get(name) ?? []}
        spark={spark[name]}
        selected={selected === name}
        isAdmin={isAdmin}
        footer={usage[name]}
        connectHref={`${basePath}/connections`}
        reviewHref={`${basePath}/approvals`}
        onOpen={() => setSelected(name)}
      />
    );
  };

  return (
    <div className="flex min-h-0 gap-6">
      <div className="min-w-0 flex-1">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <LiveDot state={killSwitch ? "offline" : live} />
            <p className="text-[13px] text-muted">
              {killSwitch
                ? "Paused by the kill switch"
                : live === "live"
                  ? `Live. ${activeCount} of 22 agents busy.`
                  : live === "connecting"
                    ? "Connecting to live updates"
                    : "Live updates paused, reconnecting"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              className="xl:hidden"
              onClick={() => setStreamOpen(true)}
              aria-label="Open activity stream"
            >
              <Activity aria-hidden className="size-4" />
              Activity
            </Button>
            {canRun ? (
              <Button variant="primary" onClick={runTest} loading={pending} disabled={killSwitch}>
                {!pending ? <Play aria-hidden className="size-4" /> : null}
                Run test job
              </Button>
            ) : null}
          </div>
        </div>

        <PipelineStrip statuses={statuses} displayState={displayState} />

        {/* Desktop and tablet: rows by layer */}
        <div ref={containerRef} className="relative mt-6 hidden flex-col gap-8 md:flex">
          {LAYERS.map((layer) => {
            const agents = AGENTS.filter((a) => a.layer === layer.id);
            return (
              <section key={layer.id} aria-labelledby={`layer-${layer.id}`}>
                <div className="mb-3 flex items-baseline gap-3">
                  <h2 id={`layer-${layer.id}`} className="flex items-center gap-2 text-[14px] font-semibold">
                    <span
                      aria-hidden
                      className="h-3 w-0.5 rounded-full"
                      style={{ background: layer.color }}
                    />
                    {layer.label}
                  </h2>
                  <p className="truncate text-[13px] text-muted">{layer.purpose}</p>
                </div>
                <div
                  className={cn(
                    "grid gap-3",
                    agents.length === 1
                      ? "md:grid-cols-2 lg:grid-cols-3"
                      : "md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4",
                  )}
                >
                  {agents.map((a) => card(a.name, true))}
                </div>
              </section>
            );
          })}
          <BeamLayer
            beams={beams}
            cardRefs={cardRefs}
            containerRef={containerRef}
            reduceMotion={!!reduceMotion}
            onDone={(id) => setBeams((b) => b.filter((x) => x.id !== id))}
          />
        </div>

        {/* Mobile: vertical list sorted by activity */}
        <div className="mt-6 flex flex-col gap-3 md:hidden">{byActivity.map((a) => card(a.name))}</div>
      </div>

      <ActivityStream
        events={events}
        open={streamOpen}
        onClose={() => setStreamOpen(false)}
        onSelectAgent={setSelected}
      />

      <AgentDrawer
        agent={selected && AGENTS.some((a) => a.name === selected) ? selected : null}
        siteId={siteId}
        status={selected ? statuses[selected] : undefined}
        displayState={selected ? displayState(selected) : "idle"}
        events={events.filter((e) => e.agent === selected)}
        isAdmin={isAdmin}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}

function LiveDot({ state }: { state: "connecting" | "live" | "offline" }) {
  return (
    <span className="relative inline-flex size-2.5" aria-hidden>
      {state === "live" ? <span className="live-ping absolute inset-0 rounded-full bg-accent" /> : null}
      <span
        className={cn(
          "relative size-2.5 rounded-full",
          state === "live" ? "bg-accent" : state === "offline" ? "bg-muted" : "bg-warn",
        )}
      />
    </span>
  );
}

function BeamLayer({
  beams,
  cardRefs,
  containerRef,
  reduceMotion,
  onDone,
}: {
  beams: Beam[];
  cardRefs: React.RefObject<Map<string, HTMLDivElement>>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  reduceMotion: boolean;
  onDone: (id: string) => void;
}) {
  useEffect(() => {
    if (!beams.length) return;
    const t = setTimeout(() => beams.forEach((b) => onDone(b.id)), reduceMotion ? 50 : 800);
    return () => clearTimeout(t);
  }, [beams, onDone, reduceMotion]);

  const box = containerRef.current?.getBoundingClientRect();
  if (!box || reduceMotion) return null;
  const centre = (name: string) => {
    const r = cardRefs.current.get(name)?.getBoundingClientRect();
    return r ? { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 } : null;
  };
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 z-10 overflow-visible"
      width={box.width}
      height={box.height}
    >
      <AnimatePresence>
        {beams.map((b) => {
          const a = centre(b.from);
          const c = centre(b.to);
          if (!a || !c) return null;
          return (
            <motion.line
              key={b.id}
              x1={a.x}
              y1={a.y}
              x2={c.x}
              y2={c.y}
              stroke="var(--accent)"
              strokeWidth={2}
              strokeLinecap="round"
              initial={{ pathLength: 0, opacity: 0.9 }}
              animate={{ pathLength: 1, opacity: [0.9, 0.9, 0] }}
              exit={{ opacity: 0 }}
              transition={{
                duration: 0.45,
                ease: [0.22, 1, 0.36, 1],
                opacity: { duration: 0.75, times: [0, 0.6, 1] },
              }}
            />
          );
        })}
      </AnimatePresence>
    </svg>
  );
}
