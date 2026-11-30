"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Activity, Play } from "lucide-react";
import { AGENTS, LAYERS } from "@autopilot/core/agents";
import type { AgentName } from "@autopilot/core";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { toMs } from "@/lib/format";
import type { AgentEventRow, AgentStatusRow } from "@/lib/rows";
import { AgentCard } from "./agent-card";
import { ActivityStream } from "./activity-stream";
import type { NarratorStatus } from "./console/narrate";
import { PipelineStrip } from "./pipeline-strip";
import type { DisplayState } from "./state-pill";
import { Button } from "./ui/button";
import { useToast } from "./toast";
import { cn } from "./ui/cn";

// The drawer pulls in the Supabase client and only matters once a card is opened: keep it off first paint.
const AgentDrawer = dynamic(() => import("./agent-drawer").then((m) => m.AgentDrawer), { ssr: false });

const DONE_FLASH_MS = 6000;
const FLUSH_MS = 250;
const MAX_EVENTS = 200;
const BUSY: DisplayState[] = ["working", "thinking", "queued"];
/** Mobile list order: what needs the owner first, then work in flight, then quiet agents. */
const ACTIVITY_RANK: Record<DisplayState, number> = {
  waiting_approval: 0,
  error: 1,
  blocked: 2,
  working: 3,
  thinking: 3,
  queued: 4,
  done: 5,
  idle: 6,
};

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
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduceMotion(q.matches);
    sync();
    q.addEventListener("change", sync);
    return () => q.removeEventListener("change", sync);
  }, []);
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
  const refCallbacks = useRef(new Map<string, (el: HTMLDivElement | null) => void>());
  const buffer = useRef<{ status: AgentStatusRow[]; events: AgentEventRow[] }>({ status: [], events: [] });
  const seenEvents = useRef(new Set(initialEvents.map((e) => e.id)));

  // Realtime: agent_status and agent_events for this site, batched every 250 ms.
  useEffect(() => {
    let client: SupabaseClient | null = null;
    let resyncTimer: ReturnType<typeof setTimeout> | undefined;
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    void (async () => {
      // Loaded after first paint: the realtime client is the largest script on this page.
      const { supabaseBrowser } = await import("@/lib/supabase/client");
      if (cancelled) return;
      const sb = (client = supabaseBrowser());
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
          let next = prev;
          for (const s of status) {
            const cur = next[s.agent];
            // Never let an older snapshot overwrite a newer live update, and keep the same object when
            // nothing changed (resync returns identical rows) so the cards do not re-render.
            if (cur && (toMs(s.last_event_at) < toMs(cur.last_event_at) || sameStatus(cur, s))) continue;
            if (next === prev) next = { ...prev };
            next[s.agent] = s;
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
      if (channel && client) void client.removeChannel(channel);
    };
  }, [siteId]);

  // Clock: re-render when the next done flash ends, and every 30 s so relative times stay fresh.
  // A one second tick would re-render all 22 cards every second for nothing.
  useEffect(() => {
    const next = Math.min(...Object.values(doneUntil).filter((t) => t > Date.now()));
    const t = setTimeout(() => setNow(Date.now()), Number.isFinite(next) ? next - Date.now() + 50 : 30_000);
    return () => clearTimeout(t);
  }, [doneUntil, now]);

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
  // Reads the live URL so the callback stays stable and memoised cards do not re-render on every change.
  const setSelected = useCallback(
    (agent: AgentName | null) => {
      const q = new URLSearchParams(window.location.search);
      if (agent) q.set("agent", agent);
      else q.delete("agent");
      router.replace(`${pathname}${q.size ? `?${q}` : ""}`, { scroll: false });
    },
    [router, pathname],
  );

  // Last 3 events per agent. An agent whose events did not change keeps the same array (memoised cards).
  const recentCache = useRef(new Map<string, AgentEventRow[]>());
  const recentByAgent = useMemo(() => {
    const m = new Map<string, AgentEventRow[]>();
    for (const e of events) {
      const list = m.get(e.agent) ?? [];
      if (list.length < 3) list.push(e);
      m.set(e.agent, list);
    }
    for (const [agent, list] of m) {
      const prev = recentCache.current.get(agent);
      if (prev && prev.length === list.length && prev.every((e, i) => e.id === list[i]!.id))
        m.set(agent, prev);
    }
    recentCache.current = m;
    return m;
  }, [events]);

  const activeCount = AGENTS.filter((a) => BUSY.includes(displayState(a.name))).length;
  const attention = [
    { state: "waiting_approval", label: "waiting for you", dot: "bg-warn" },
    { state: "blocked", label: "blocked", dot: "border border-muted" },
    { state: "error", label: "with errors", dot: "bg-bad" },
  ]
    .map((a) => ({ ...a, count: AGENTS.filter((m) => displayState(m.name) === a.state).length }))
    .filter((a) => a.count > 0);

  // Mobile: one list, agents that need attention or are busy first, then by most recent activity.
  const byActivity = useMemo(
    () =>
      [...AGENTS].sort((a, b) => {
        const rank = (n: AgentName) => ACTIVITY_RANK[displayState(n)];
        return (
          rank(a.name) - rank(b.name) ||
          toMs(statuses[b.name]?.last_event_at) - toMs(statuses[a.name]?.last_event_at)
        );
      }),
    [statuses, displayState],
  );

  const runTest = () =>
    startTransition(async () => {
      const r = await startJob(siteId, "demo");
      if (!r.ok) toast.show({ tone: "error", message: r.error ?? "Could not start the test job." });
      else toast.show({ message: "Test job queued. Watch Conductor, Scout and Doctor." });
    });

  // One set of cards for every width. Below md the layer wrappers collapse (display: contents) and the
  // cards become one list ordered by activity through the CSS order property, so the DOM is not doubled.
  const mobileOrder = new Map(byActivity.map((a, i) => [a.name, i]));
  // One stable ref callback per card, so memoised cards are not detached and re-attached every render.
  const cardRef = (name: AgentName) => {
    let cb = refCallbacks.current.get(name);
    if (!cb) {
      cb = (el: HTMLDivElement | null) => {
        if (el) cardRefs.current.set(name, el);
        else cardRefs.current.delete(name);
      };
      refCallbacks.current.set(name, cb);
    }
    return cb;
  };
  const card = (name: AgentName) => {
    const meta = AGENTS.find((a) => a.name === name)!;
    return (
      <AgentCard
        key={name}
        ref={cardRef(name)}
        meta={meta}
        status={statuses[name]}
        displayState={displayState(name)}
        recent={recentByAgent.get(name) ?? []}
        spark={spark[name]}
        selected={selected === name}
        isAdmin={isAdmin}
        footer={usage[name]}
        basePath={basePath}
        mobileOrder={mobileOrder.get(name) ?? 0}
        onOpen={setSelected}
      />
    );
  };
  // The console shares this page's single Realtime subscription: the floor owns the channel.
  const narratorStatuses = useMemo<NarratorStatus[]>(
    () =>
      AGENTS.map((a) => statuses[a.name])
        .filter((s): s is AgentStatusRow => !!s)
        .map((s) => ({
          agent: s.agent,
          state: s.state,
          task: s.current_task_plain,
          blockedBy: s.blocked_by,
          at: s.last_event_at,
        })),
    [statuses],
  );

  return (
    <div className="flex min-h-0 gap-6">
      <div className="min-w-0 flex-1">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
            <p className="flex items-center gap-3 text-[13px] text-muted">
              <LiveDot state={killSwitch ? "offline" : live} />
              {killSwitch
                ? "Paused by the kill switch"
                : live === "live"
                  ? `Live. ${activeCount} of 22 agents busy.`
                  : live === "connecting"
                    ? "Connecting to live updates"
                    : "Live updates paused, reconnecting"}
            </p>
            {attention.length > 0 ? (
              <ul
                className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]"
                aria-label="Needs attention"
              >
                {attention.map((a) => (
                  <li key={a.label} className="flex items-center gap-1.5">
                    <span aria-hidden className={cn("size-1.5 rounded-full", a.dot)} />
                    <span className="tabular font-mono text-[12px]">{a.count}</span>
                    <span className="text-muted">{a.label}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              className="xl:hidden"
              onClick={() => setStreamOpen(true)}
              aria-label="Open the live console"
            >
              <Activity aria-hidden className="size-4" />
              Live console
            </Button>
            {canRun ? (
              <Button variant="primary" onClick={runTest} loading={pending} disabled={killSwitch}>
                {!pending ? <Play aria-hidden className="size-4" /> : null}
                Run test job
              </Button>
            ) : null}
          </div>
        </div>

        <PipelineStrip displayState={displayState} />

        <div ref={containerRef} className="relative mt-6 flex flex-col gap-3 md:gap-8">
          {LAYERS.map((layer) => {
            const agents = AGENTS.filter((a) => a.layer === layer.id);
            return (
              <section key={layer.id} aria-labelledby={`layer-${layer.id}`} className="contents md:block">
                <div className="mb-3 hidden items-baseline gap-3 md:flex">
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
                    "contents md:grid md:gap-3",
                    agents.length === 1
                      ? "md:grid-cols-2 lg:grid-cols-3"
                      : "md:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4",
                  )}
                >
                  {agents.map((a) => card(a.name))}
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
      </div>

      <ActivityStream
        siteId={siteId}
        events={events}
        live={killSwitch ? "offline" : live}
        statuses={narratorStatuses}
        open={streamOpen}
        onClose={() => setStreamOpen(false)}
        onSelectAgent={setSelected}
      />

      <AgentDrawer
        agent={selected && AGENTS.some((a) => a.name === selected) ? selected : null}
        siteId={siteId}
        basePath={basePath}
        status={selected ? statuses[selected] : undefined}
        displayState={selected ? displayState(selected) : "idle"}
        liveEvents={events.filter((e) => e.agent === selected)}
        isAdmin={isAdmin}
        onClose={() => setSelected(null)}
      />
    </div>
  );
}

/** True when a status row carries nothing new for the card (Realtime and REST format timestamps differently). */
function sameStatus(a: AgentStatusRow, b: AgentStatusRow): boolean {
  return (
    a.state === b.state &&
    a.current_task_plain === b.current_task_plain &&
    Number(a.progress ?? -1) === Number(b.progress ?? -1) &&
    a.blocked_by === b.blocked_by &&
    a.paused === b.paused &&
    a.run_id === b.run_id &&
    a.today_found === b.today_found &&
    a.today_fixed === b.today_fixed &&
    toMs(a.last_event_at) === toMs(b.last_event_at) &&
    JSON.stringify(a.last_change) === JSON.stringify(b.last_change)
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
      {beams.map((b) => {
        const a = centre(b.from);
        const c = centre(b.to);
        if (!a || !c) return null;
        const len = Math.ceil(Math.hypot(c.x - a.x, c.y - a.y));
        // CSS draws the line in 450 ms then fades it (globals.css .beam); no animation library needed.
        return (
          <line
            key={b.id}
            className="beam"
            x1={a.x}
            y1={a.y}
            x2={c.x}
            y2={c.y}
            stroke="var(--accent)"
            strokeWidth={2}
            strokeLinecap="round"
            strokeDasharray={len}
            style={{ "--len": len } as React.CSSProperties}
          />
        );
      })}
    </svg>
  );
}
