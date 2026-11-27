// C13 update impact analysis and the learning store (spec sections 14 and 23): fix outcomes and experiments
// from every client roll up into anonymous playbook rows per niche, kind and variant, and Thompson sampling
// picks the next format to try. Pure functions; the worker reads the tables and writes `playbook`.

export interface Outcome {
  niche: string;
  kind: string; // "agent" for fix outcomes, "title" or "format" for experiments
  variant: string;
  success: boolean;
  uplift: number | null; // relative 28 day change in clicks, when measured
}

export interface PlaybookRow {
  niche: string;
  kind: string;
  variant: string;
  successes: number;
  trials: number;
  mean_uplift: number | null;
}

export function aggregatePlaybook(outcomes: Outcome[]): PlaybookRow[] {
  const rows = new Map<string, PlaybookRow & { upliftSum: number; upliftN: number }>();
  for (const o of outcomes) {
    const id = JSON.stringify([o.niche, o.kind, o.variant]);
    const r = rows.get(id) ?? {
      niche: o.niche,
      kind: o.kind,
      variant: o.variant,
      successes: 0,
      trials: 0,
      mean_uplift: null,
      upliftSum: 0,
      upliftN: 0,
    };
    r.trials++;
    if (o.success) r.successes++;
    if (o.uplift !== null && Number.isFinite(o.uplift)) {
      r.upliftSum += o.uplift;
      r.upliftN++;
    }
    rows.set(id, r);
  }
  return [...rows.values()]
    .map(({ upliftSum, upliftN, ...r }) => ({
      ...r,
      mean_uplift: upliftN ? Math.round((upliftSum / upliftN) * 10_000) / 10_000 : null,
    }))
    .sort(
      (a, b) =>
        a.niche.localeCompare(b.niche) || a.kind.localeCompare(b.kind) || a.variant.localeCompare(b.variant),
    );
}

const DAY = 86_400_000;
export const IMPACT_WINDOW_DAYS = 28;

/**
 * Clicks on the changed pages in the 28 days before and after a fix went live. Null until the full window
 * has passed or when Search Console has no rows for the pages (never a guessed number).
 */
export function clickDelta(
  rows: { date: string; page: string; clicks: number }[],
  pages: string[],
  liveAt: Date,
  now: Date = new Date(),
): { before: number; after: number; uplift: number } | null {
  if (now.getTime() - liveAt.getTime() < IMPACT_WINDOW_DAYS * DAY) return null;
  const want = new Set(pages.map(pagePath));
  const start = liveAt.getTime() - IMPACT_WINDOW_DAYS * DAY;
  const end = liveAt.getTime() + IMPACT_WINDOW_DAYS * DAY;
  let before = 0;
  let after = 0;
  let seen = 0;
  for (const r of rows) {
    if (!want.has(pagePath(r.page))) continue;
    const t = Date.parse(`${r.date}T00:00:00Z`);
    if (t >= start && t < liveAt.getTime()) before += r.clicks;
    else if (t >= liveAt.getTime() && t < end) after += r.clicks;
    else continue;
    seen++;
  }
  if (!seen) return null;
  return { before, after, uplift: (after - before) / Math.max(before, 1) };
}

/** URL path without query, hash or trailing slash ("/" for the home page), so full URLs and paths compare. */
export function pagePath(u: string): string {
  let p: string;
  try {
    p = new URL(u).pathname;
  } catch {
    p = u.replace(/[?#].*$/, "");
  }
  p = p.replace(/\/+$/, "");
  return p.startsWith("/") ? p || "/" : `/${p}`;
}

/** A fix succeeds when it stayed live and did not lose clicks on its pages (when that is known yet). */
export function fixSucceeded(status: "live" | "rolled_back", delta: { uplift: number } | null): boolean {
  return status === "live" && (delta === null || delta.uplift >= 0);
}

/** Seeded random source (mulberry32) for repeatable sampling in tests. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function normal(rand: () => number): number {
  const u = Math.max(rand(), Number.EPSILON);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Gamma(shape, 1) by Marsaglia and Tsang. */
function gamma(shape: number, rand: () => number): number {
  if (shape < 1) return gamma(shape + 1, rand) * Math.pow(Math.max(rand(), Number.EPSILON), 1 / shape);
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (
      u < 1 - 0.0331 * x ** 4 ||
      Math.log(Math.max(u, Number.EPSILON)) < 0.5 * x * x + d * (1 - v + Math.log(v))
    )
      return d * v;
  }
}

/** One draw from Beta(a, b). */
export function sampleBeta(a: number, b: number, rand: () => number = Math.random): number {
  const x = gamma(a, rand);
  const y = gamma(b, rand);
  return x / (x + y);
}

export interface Arm {
  variant: string;
  successes: number;
  trials: number;
}

/** Thompson sampling: draw from Beta(successes + 1, failures + 1) per arm and pick the highest draw. */
export function thompsonChoose(arms: Arm[], rand: () => number = Math.random): string | null {
  let best: { variant: string; draw: number } | null = null;
  for (const arm of arms) {
    const failures = Math.max(0, arm.trials - arm.successes);
    const draw = sampleBeta(arm.successes + 1, failures + 1, rand);
    if (!best || draw > best.draw) best = { variant: arm.variant, draw };
  }
  return best?.variant ?? null;
}
