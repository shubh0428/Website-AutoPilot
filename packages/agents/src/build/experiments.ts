// Scribe and Radar, C16 title experiments: pick pages with many impressions but a click rate below the site
// median, try one new title, and after 28 days keep it only when the click rate went up (sequential test:
// the 28 days before the change against the 28 days after, clicks divided by impressions).
const DAY_MS = 86_400_000;

export const EXPERIMENT_DAYS = 28;
export const MIN_IMPRESSIONS = 200;
/** Fewer impressions than this after the change is not enough to call a winner; the old title comes back. */
export const MIN_AFTER_IMPRESSIONS = 100;

export interface GscRow {
  date: string; // YYYY-MM-DD
  page: string;
  clicks: number;
  impressions: number;
}

export interface PageStats {
  page: string;
  clicks: number;
  impressions: number;
  ctr: number;
}

const dayStart = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`);

/** Clicks and impressions per page for rows with from <= date < to. */
export function aggregate(rows: GscRow[], from: number, to: number): Map<string, PageStats> {
  const out = new Map<string, PageStats>();
  for (const r of rows) {
    const t = dayStart(r.date);
    if (t < from || t >= to || !r.page) continue;
    const s = out.get(r.page) ?? { page: r.page, clicks: 0, impressions: 0, ctr: 0 };
    s.clicks += r.clicks;
    s.impressions += r.impressions;
    out.set(r.page, s);
  }
  for (const s of out.values()) s.ctr = s.impressions ? s.clicks / s.impressions : 0;
  return out;
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid]! : (v[mid - 1]! + v[mid]!) / 2;
}

/** Pages worth a title experiment over the last 28 days: at least 200 impressions and a click rate below the site median. */
export function pickTitleCandidates(
  rows: GscRow[],
  now: Date,
  opts: { exclude?: string[]; limit?: number } = {},
): { candidates: PageStats[]; medianCtr: number } {
  const to = Date.parse(now.toISOString().slice(0, 10) + "T00:00:00Z");
  const stats = [...aggregate(rows, to - EXPERIMENT_DAYS * DAY_MS, to).values()].filter(
    (s) => s.impressions > 0,
  );
  const medianCtr = median(stats.map((s) => s.ctr));
  const candidates = stats
    .filter(
      (s) => s.impressions >= MIN_IMPRESSIONS && s.ctr < medianCtr && !(opts.exclude ?? []).includes(s.page),
    )
    .sort((a, b) => b.impressions - a.impressions || a.page.localeCompare(b.page))
    .slice(0, opts.limit ?? 3);
  return { candidates, medianCtr };
}

export type ExperimentDecision =
  | { action: "wait"; daysLeft: number }
  | {
      action: "keep" | "revert";
      kept: boolean;
      ctrBefore: number | null;
      ctrAfter: number | null;
      impressionsBefore: number;
      impressionsAfter: number;
    };

const round = (n: number | null) => (n === null ? null : Math.round(n * 10_000) / 10_000);

/** Pure decision for one running experiment. `startedAt` is when the new title went live. */
export function decideExperiment(o: {
  page: string;
  startedAt: Date;
  now: Date;
  rows: GscRow[];
}): ExperimentDecision {
  const start = Date.parse(o.startedAt.toISOString().slice(0, 10) + "T00:00:00Z");
  const end = start + EXPERIMENT_DAYS * DAY_MS;
  if (o.now.getTime() < end) return { action: "wait", daysLeft: Math.ceil((end - o.now.getTime()) / DAY_MS) };
  const rows = o.rows.filter((r) => r.page === o.page);
  const before = aggregate(rows, start - EXPERIMENT_DAYS * DAY_MS, start).get(o.page);
  const after = aggregate(rows, start, end).get(o.page);
  const ctrBefore = before?.impressions ? before.ctr : null;
  const ctrAfter = after?.impressions ? after.ctr : null;
  const kept =
    ctrBefore !== null &&
    ctrAfter !== null &&
    (after?.impressions ?? 0) >= MIN_AFTER_IMPRESSIONS &&
    ctrAfter > ctrBefore;
  return {
    action: kept ? "keep" : "revert",
    kept,
    ctrBefore: round(ctrBefore),
    ctrAfter: round(ctrAfter),
    impressionsBefore: before?.impressions ?? 0,
    impressionsAfter: after?.impressions ?? 0,
  };
}

/** Prompt for one new title in the Scribe writeMeta style. */
export function titleVariantRequest(o: {
  brand: string;
  topic: string;
  currentTitle: string;
  bannedClaims: string[];
}) {
  return {
    system:
      "You write search titles for small business websites. Plain English, no hype, no em dashes or en dashes. Never invent facts, numbers or claims that are not in the page data. Write a title that makes the page's topic clearer to searchers than the current one. Reply with exactly one line: TITLE: ...",
    prompt: `Brand: ${o.brand}\nPage topic: ${o.topic}\nCurrent title: ${o.currentTitle}\nTitle 30 to 60 characters, different from the current one.\nBanned claims: ${o.bannedClaims.join("; ") || "none"}`,
    maxTokens: 80,
  };
}

export const parseTitle = (text: string) => text.match(/TITLE:\s*(.+)/)?.[1]?.trim() ?? null;

/** A plain variant from the page's own topic when the model gives no usable line; null when none differs from the current title. */
export function templateTitle(topic: string, brand: string, currentTitle: string): string | null {
  const clean = topic.replace(/\s*[|]\s*.*$/, "").trim();
  const options = [`${clean} | ${brand}`, `${brand}: ${clean}`, `${clean}, by ${brand}`].map((t) =>
    t.length > 60 ? t.slice(0, 60).replace(/\s+\S*$/, "") : t,
  );
  return (
    options.find((t) => t.toLowerCase() !== currentTitle.trim().toLowerCase() && clean.length > 0) ?? null
  );
}
