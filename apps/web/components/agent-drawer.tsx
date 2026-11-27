"use client";
import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowRight, KeyRound, Pause } from "lucide-react";
import { AGENT_BY_NAME, LAYER_BY_ID } from "@autopilot/core/agents";
import type { AgentName } from "@autopilot/core";
import { setAgentPaused, signScreenshots } from "@/app/(app)/[org]/sites/[siteId]/actions";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clockTime, relativeTime, toMs } from "@/lib/format";
import type { AgentEventRow, AgentStatusRow } from "@/lib/rows";
import { blockerAction, blockerFor } from "./agent-card";
import { AgentGlyph } from "./agent-glyph";
import { StatePill, type DisplayState } from "./state-pill";
import { useToast } from "./toast";
import { Drawer } from "./ui/drawer";
import { cn } from "./ui/cn";

const KIND_LABEL: Record<string, string> = {
  status: "Status",
  thought_summary: "Working on",
  tool_call: "Tool call",
  finding: "Finding",
  change_proposed: "Change proposed",
  waiting_approval: "Waiting for approval",
  published: "Published",
  rolled_back: "Rolled back",
  error: "Error",
  metric: "Metric",
};

const FIX_STATE: Record<string, { label: string; tone: string }> = {
  drafting: { label: "Drafting", tone: "text-muted" },
  testing: { label: "Testing", tone: "text-fg" },
  failed: { label: "Failed", tone: "text-bad" },
  awaiting_approval: { label: "Waiting approval", tone: "text-warn" },
  approved: { label: "Approved", tone: "text-fg" },
  publishing: { label: "Publishing", tone: "text-fg" },
  live: { label: "Live", tone: "text-ok" },
  rolled_back: { label: "Rolled back", tone: "text-bad" },
};

interface RunRow {
  id: string;
  job_type: string;
  status: string;
  attempt: number;
  started_at: string | null;
  created_at: string;
  error_plain: string | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number | string;
}

interface FixRow {
  id: string;
  title_plain: string;
  status: string;
  created_at: string;
}

const SECRET_KEY =
  /token|secret|password|passwd|authorization|cookie|api[_-]?key|credential|session|signature/i;

/** Tool call payloads with secrets hidden, long text cut and deep nesting folded. Safe to show any member. */
function sanitisePayload(value: unknown, depth = 0): unknown {
  if (typeof value === "string")
    return value.length > 280 ? `${value.slice(0, 280)}... (${value.length} characters)` : value;
  if (value === null || typeof value !== "object") return value;
  if (depth >= 4) return "(nested data hidden)";
  if (Array.isArray(value)) {
    const head = value.slice(0, 10).map((v) => sanitisePayload(v, depth + 1));
    return value.length > 10 ? [...head, `and ${value.length - 10} more`] : head;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "handoff") continue;
    out[k] = SECRET_KEY.test(k) ? "(hidden)" : sanitisePayload(v, depth + 1);
  }
  return out;
}

/** Storage paths of evidence screenshots anywhere in a payload (screenshot, screenshots, screenshot_path). */
function screenshotPaths(payload: Record<string, unknown> | null | undefined, depth = 0): string[] {
  if (!payload || typeof payload !== "object" || depth > 3) return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(payload)) {
    if (/screenshot/i.test(k)) {
      if (typeof v === "string") out.push(v);
      else if (Array.isArray(v)) out.push(...v.filter((x): x is string => typeof x === "string"));
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      out.push(...screenshotPaths(v as Record<string, unknown>, depth + 1));
    }
  }
  return out.filter((p) => !/^https?:/i.test(p));
}

export function AgentDrawer({
  agent,
  siteId,
  basePath,
  status,
  displayState,
  liveEvents,
  isAdmin,
  onClose,
}: {
  agent: AgentName | null;
  siteId: string;
  basePath: string;
  status: AgentStatusRow | undefined;
  displayState: DisplayState;
  liveEvents: AgentEventRow[];
  isAdmin: boolean;
  onClose: () => void;
}) {
  if (!agent) return null;
  return (
    <AgentDrawerBody
      key={agent}
      agent={agent}
      siteId={siteId}
      basePath={basePath}
      status={status}
      displayState={displayState}
      liveEvents={liveEvents}
      isAdmin={isAdmin}
      onClose={onClose}
    />
  );
}

function AgentDrawerBody({
  agent,
  siteId,
  basePath,
  status,
  displayState,
  liveEvents,
  isAdmin,
  onClose,
}: {
  agent: AgentName;
  siteId: string;
  basePath: string;
  status: AgentStatusRow | undefined;
  displayState: DisplayState;
  liveEvents: AgentEventRow[];
  isAdmin: boolean;
  onClose: () => void;
}) {
  const meta = AGENT_BY_NAME[agent];
  const layer = LAYER_BY_ID[meta.layer];
  const toast = useToast();
  const [history, setHistory] = useState<AgentEventRow[] | null>(null);
  const [fixes, setFixes] = useState<FixRow[]>([]);
  const [run, setRun] = useState<RunRow | null>(null);
  const [shots, setShots] = useState<Record<string, string>>({});
  const [paused, setPaused] = useState(status?.paused ?? false);
  const [pausing, startPause] = useTransition();
  const runId = status?.run_id ?? null;

  useEffect(() => setPaused(status?.paused ?? false), [status?.paused]);

  useEffect(() => {
    let cancelled = false;
    const sb = supabaseBrowser();
    void Promise.all([
      sb
        .from("agent_events")
        .select("*")
        .eq("site_id", siteId)
        .eq("agent", agent)
        .order("created_at", { ascending: false })
        .limit(60),
      sb
        .from("fixes")
        .select("id, title_plain, status, created_at")
        .eq("site_id", siteId)
        .eq("agent", agent)
        .order("created_at", { ascending: false })
        .limit(5),
    ]).then(([ev, fx]) => {
      if (cancelled) return;
      setHistory((ev.data ?? []) as AgentEventRow[]);
      setFixes((fx.data ?? []) as FixRow[]);
    });
    return () => {
      cancelled = true;
    };
  }, [agent, siteId]);

  useEffect(() => {
    if (!runId) {
      setRun(null);
      return;
    }
    let cancelled = false;
    void supabaseBrowser()
      .from("agent_runs")
      .select(
        "id, job_type, status, attempt, started_at, created_at, error_plain, model, tokens_in, tokens_out, cost_usd",
      )
      .eq("id", runId)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setRun((data as RunRow | null) ?? null);
      });
    return () => {
      cancelled = true;
    };
  }, [runId]);

  // Live events from the floor first, then older history; one list, newest first.
  const events = useMemo(() => {
    const seen = new Set<string>();
    return [...liveEvents, ...(history ?? [])]
      .filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)))
      .sort((a, b) => toMs(b.created_at) - toMs(a.created_at));
  }, [liveEvents, history]);

  const evidence = useMemo(
    () => [...new Set(events.flatMap((e) => screenshotPaths(e.payload)))].slice(0, 6),
    [events],
  );
  const evidenceKey = evidence.join("|");
  useEffect(() => {
    if (!evidenceKey) return;
    let cancelled = false;
    void signScreenshots(siteId, evidenceKey.split("|")).then((r) => {
      if (!cancelled) setShots(r);
    });
    return () => {
      cancelled = true;
    };
  }, [evidenceKey, siteId]);

  const togglePause = () => {
    const next = !paused;
    setPaused(next);
    startPause(async () => {
      const r = await setAgentPaused(siteId, agent, next);
      if (!r.ok) {
        setPaused(!next);
        toast.show({ tone: "error", message: r.error ?? `${agent} could not be changed.` });
        return;
      }
      toast.show({
        message: next ? `${agent} is paused on this site.` : `${agent} is back on.`,
        undo: () =>
          void setAgentPaused(siteId, agent, !next).then((u) => {
            if (u.ok) setPaused(!next);
            else toast.show({ tone: "error", message: u.error ?? "Undo failed." });
          }),
      });
    });
  };

  const blocker = displayState === "blocked" ? blockerFor(status?.blocked_by) : null;
  const specific = meta.owns.length < 32;
  const toolCalls = events.filter((e) => e.kind === "tool_call");

  return (
    <Drawer
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <AgentGlyph name={agent} />
          {agent}
        </span>
      }
      description={
        <span className="inline-flex items-center gap-2">
          <span>{meta.subtitle}.</span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-1.5 rounded-full" style={{ background: layer.color }} />
            {layer.label} layer
          </span>
        </span>
      }
    >
      <div className="flex flex-col gap-6">
        <section aria-label="Now" className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            {paused ? (
              <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line-strong px-2 text-[12px] font-medium text-muted">
                <Pause aria-hidden className="size-3" strokeWidth={2} />
                Paused
              </span>
            ) : (
              <StatePill state={displayState} />
            )}
            <p className="min-w-0 flex-1 text-[13px] leading-5">
              {paused ? "Paused by the owner" : (status?.current_task_plain ?? "Waiting for the next job")}
            </p>
          </div>
          {blocker ? (
            <div className="flex items-start gap-3 rounded-[8px] border border-line bg-surface-2 p-3 text-[13px] leading-5">
              <KeyRound aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.75} />
              <div className="min-w-0 flex-1">
                <p>
                  {agent} needs {blocker.label}. It unlocks {blocker.unlocks}.
                </p>
                <Link
                  href={`${basePath}/${blocker.screen}`}
                  className="touch-target mt-2 inline-flex h-8 items-center rounded-[8px] border border-line-strong px-3 font-medium hover:bg-surface"
                >
                  {blockerAction(blocker)}
                </Link>
              </div>
            </div>
          ) : null}
          {isAdmin ? (
            <div className="flex items-center justify-between gap-4 rounded-[8px] border border-line p-3">
              <div className="text-[13px] leading-5">
                <p id="pause-label" className="font-medium">
                  Pause this agent
                </p>
                <p className="text-muted">
                  {paused
                    ? `${agent} skips new work on this site until you turn it back on.`
                    : "Stops new work for this agent only. The rest of the team keeps going."}
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={paused}
                aria-labelledby="pause-label"
                aria-busy={pausing || undefined}
                onClick={togglePause}
                className="touch-target inline-flex h-9 shrink-0 items-center rounded-[8px] px-1"
              >
                <span
                  aria-hidden
                  className={cn(
                    "relative h-5 w-9 rounded-full border transition-colors duration-200",
                    paused ? "border-warn bg-warn" : "border-line-strong bg-surface-2",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 left-0.5 size-3.5 rounded-full transition-transform duration-200 ease-[var(--ease-out)]",
                      paused ? "translate-x-4 bg-bg" : "bg-muted",
                    )}
                  />
                </span>
              </button>
            </div>
          ) : null}
        </section>

        <section aria-labelledby="run-h">
          <h3 id="run-h" className="mb-2 text-[14px] font-semibold">
            {run && !["queued", "running", "waiting"].includes(run.status) ? "Last run" : "Current run"}
          </h3>
          {run ? (
            <div className="rounded-[8px] border border-line p-3 text-[13px]">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                <div>
                  <dt className="text-muted">Job</dt>
                  <dd>{run.job_type.replace("_", " ")}</dd>
                </div>
                <div>
                  <dt className="text-muted">Status</dt>
                  <dd className={run.status === "failed" ? "text-bad" : undefined}>{run.status}</dd>
                </div>
                <div>
                  <dt className="text-muted">Started</dt>
                  <dd className="tabular font-mono text-[12px]">
                    {run.started_at ? clockTime(run.started_at) : "Not yet"}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">Attempt</dt>
                  <dd className="tabular font-mono text-[12px]">{Math.max(1, run.attempt)}</dd>
                </div>
              </dl>
              {isAdmin ? (
                <p className="mt-2 flex justify-between gap-3 border-t border-line pt-2 font-mono text-[12px] text-muted">
                  <span className="truncate">{run.model ?? "No model call"}</span>
                  <span className="tabular">
                    {(run.tokens_in + run.tokens_out).toLocaleString("en-US")} tok, $
                    {Number(run.cost_usd).toFixed(2)}
                  </span>
                </p>
              ) : null}
              {run.error_plain ? <p className="mt-2 text-bad">{run.error_plain}</p> : null}
            </div>
          ) : (
            <p className="text-[13px] text-muted">
              No run in progress. {agent} starts when Conductor hands it the next job.
            </p>
          )}
        </section>

        <section aria-labelledby="about-h">
          <h3 id="about-h" className="mb-2 text-[14px] font-semibold">
            What {agent} does
          </h3>
          <p className="text-[14px] leading-6">{meta.job}.</p>
          <dl className="mt-3 grid gap-3 text-[13px] sm:grid-cols-2">
            <div className="rounded-[8px] border border-line p-3">
              <dt className="text-muted">Problems owned</dt>
              <dd className="mt-1 font-mono text-[12px] leading-5">
                {specific ? meta.owns.join(", ") : "All 32 rules"}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line p-3">
              <dt className="text-muted">Tools</dt>
              <dd className="mt-1 leading-5">{meta.tools}</dd>
            </div>
          </dl>
        </section>

        {fixes.length > 0 ? (
          <section aria-labelledby="changes-h">
            <h3 id="changes-h" className="mb-2 text-[14px] font-semibold">
              Changes by {agent}
            </h3>
            <ul className="flex flex-col rounded-[8px] border border-line">
              {fixes.map((f) => (
                <li key={f.id} className="border-b border-line last:border-0">
                  <Link
                    href={`${basePath}/changes/${f.id}`}
                    className="flex min-h-11 items-center gap-3 px-3 py-2 text-[13px] hover:bg-surface-2"
                  >
                    <span className="min-w-0 flex-1 truncate">{f.title_plain || "Untitled change"}</span>
                    <span className={cn("shrink-0 text-[12px] font-medium", FIX_STATE[f.status]?.tone)}>
                      {FIX_STATE[f.status]?.label ?? f.status}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {evidence.length > 0 ? (
          <section aria-labelledby="evidence-h">
            <h3 id="evidence-h" className="mb-2 text-[14px] font-semibold">
              Evidence
            </h3>
            <ul className="grid grid-cols-3 gap-2">
              {evidence.map((p) =>
                shots[p] ? (
                  <li key={p}>
                    <a
                      href={shots[p]}
                      target="_blank"
                      rel="noreferrer"
                      className="block overflow-hidden rounded-[8px] border border-line hover:border-line-strong"
                    >
                      <img
                        src={shots[p]}
                        alt={`Screenshot captured by ${agent}`}
                        loading="lazy"
                        className="aspect-[4/3] w-full object-cover object-top"
                      />
                    </a>
                  </li>
                ) : (
                  <li key={p} aria-hidden className="aspect-[4/3] rounded-[8px] bg-surface-2" />
                ),
              )}
            </ul>
          </section>
        ) : null}

        {toolCalls.length > 0 ? (
          <section aria-labelledby="tools-h">
            <h3 id="tools-h" className="mb-2 text-[14px] font-semibold">
              Tool calls
            </h3>
            <ul className="flex flex-col gap-2">
              {toolCalls.slice(0, 8).map((e) => (
                <li key={e.id} className="rounded-[8px] border border-line">
                  <details className="group">
                    <summary className="touch-target flex min-h-10 cursor-pointer list-none items-center gap-3 px-3 py-2 text-[13px]">
                      <span className="min-w-0 flex-1">{e.message_plain}</span>
                      <time
                        dateTime={e.created_at}
                        className="tabular shrink-0 font-mono text-[12px] text-muted"
                      >
                        {clockTime(e.created_at)}
                      </time>
                    </summary>
                    <pre className="max-h-64 overflow-auto border-t border-line bg-surface-2 p-3 font-mono text-[12px] leading-5 text-muted">
                      {JSON.stringify(sanitisePayload(e.payload ?? {}), null, 2)}
                    </pre>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="timeline-h">
          <h3 id="timeline-h" className="mb-3 text-[14px] font-semibold">
            Timeline
          </h3>
          {history === null && events.length === 0 ? (
            <ol aria-hidden className="flex flex-col gap-3">
              {[0, 1, 2].map((i) => (
                <li key={i} className="h-10 rounded-[8px] bg-surface-2" />
              ))}
            </ol>
          ) : events.length === 0 ? (
            <p className="text-[13px] text-muted">
              No events yet for {agent} on this site. Each step it takes shows up here as a plain sentence.
            </p>
          ) : (
            <ol className="relative flex flex-col gap-4 border-l border-line pl-4">
              {events.map((e) => (
                <li key={e.id} className="relative text-[13px]">
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-1.5 -left-[20.5px] size-2 rounded-full border-2 border-surface",
                      e.kind === "error"
                        ? "bg-bad"
                        : e.kind === "finding"
                          ? "bg-warn"
                          : e.kind === "published"
                            ? "bg-ok"
                            : "bg-muted",
                    )}
                  />
                  <div className="flex items-baseline gap-2">
                    <span className={cn("font-medium", e.kind === "error" ? "text-bad" : "text-muted")}>
                      {KIND_LABEL[e.kind] ?? e.kind}
                    </span>
                    <time
                      dateTime={e.created_at}
                      title={new Date(toMs(e.created_at)).toLocaleString("en-GB")}
                      className="tabular font-mono text-[12px] text-muted"
                    >
                      {relativeTime(e.created_at) === "now"
                        ? "just now"
                        : `${relativeTime(e.created_at)} ago`}
                    </time>
                  </div>
                  <p className="leading-5">{e.message_plain}</p>
                  {typeof e.payload?.fix_id === "string" ? (
                    <Link
                      href={`${basePath}/changes/${e.payload.fix_id}`}
                      className="touch-target mt-1 inline-flex h-7 items-center gap-1 text-[12px] font-medium text-accent hover:underline"
                    >
                      Open the change
                      <ArrowRight aria-hidden className="size-3" strokeWidth={1.75} />
                    </Link>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Drawer>
  );
}
