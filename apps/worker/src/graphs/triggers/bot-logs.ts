// C05 bot log watcher (spec section 15): the Vercel log drain webhook counts crawler hits per page and day
// into bot_visits; this daily job tells Lens's card which bots read the site yesterday and flags when no
// AI crawler has visited for 7 days.
import { BOTS } from "@autopilot/core";
import type { JobContext } from "../../runtime/context";
import { DAY_MS, isoDay, recordEvent } from "./common";
import { ensureLogDrain } from "../../ship/log-drain";

const AI_TOKENS = new Set(BOTS.filter((b) => b.purpose !== "search").map((b) => b.token));
const QUIET_DAYS = 7;

export interface BotDay {
  bot: string;
  pages: number;
  hits: number;
}

export function summariseBots(rows: { bot: string; path: string; hits: number }[]): BotDay[] {
  const by = new Map<string, { paths: Set<string>; hits: number }>();
  for (const r of rows) {
    const b = by.get(r.bot) ?? { paths: new Set<string>(), hits: 0 };
    b.paths.add(r.path);
    b.hits += Number(r.hits);
    by.set(r.bot, b);
  }
  return [...by.entries()]
    .map(([bot, v]) => ({ bot, pages: v.paths.size, hits: v.hits }))
    .sort((a, b) => b.pages - a.pages || b.hits - a.hits);
}

export async function botLogsGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("bot_logs needs a site");
  const { data: conn } = await db
    .from("connections")
    .select("meta")
    .eq("site_id", site.id)
    .eq("type", "vercel")
    .maybeSingle();
  const drainSet = Boolean((conn?.meta as { webhook_token_sha256?: string } | null)?.webhook_token_sha256);
  const { count: everSeen } = await db
    .from("bot_visits")
    .select("id", { count: "exact", head: true })
    .eq("site_id", site.id);
  if (!drainSet && !everSeen) {
    // Try to set it up rather than just asking for it: the owner connected Vercel already, and if
    // that key is allowed to do this there is nothing for them to do by hand.
    const base = process.env.APP_URL ?? "";
    const drain = base
      ? await ensureLogDrain(db, site.id, base)
      : { ok: false as const, reason: "the dashboard address is not set", blockedBy: "vercel" };
    if (drain.ok) {
      await e.status("Lens", "idle", "Crawler visit logging is set up. The first day of visits arrives tomorrow.", {
        payload: { phase: "done" },
      });
      return { drain: "created" };
    }
    await e.status("Lens", "blocked", `Crawler visits cannot be logged yet because ${drain.reason}`, {
      blockedBy: drain.blockedBy,
    });
    return { blocked: drain.blockedBy };
  }

  const yesterday = isoDay(new Date(Date.now() - DAY_MS));
  const weekStart = isoDay(new Date(Date.now() - QUIET_DAYS * DAY_MS));
  const { data: rows } = await db
    .from("bot_visits")
    .select("date, bot, path, hits")
    .eq("site_id", site.id)
    .gte("date", weekStart)
    .limit(20_000);
  const day = summariseBots((rows ?? []).filter((r) => r.date === yesterday));
  const aiWeek = (rows ?? []).filter((r) => AI_TOKENS.has(String(r.bot)) && Number(r.hits) > 0);

  const said = day.slice(0, 3).map((d) => `${d.bot} read ${d.pages} page${d.pages === 1 ? "" : "s"}`);
  const message = said.length
    ? `${said.join(", ")} yesterday`
    : "No search or AI crawler visits were logged yesterday";
  await e.status("Lens", "idle", message, { payload: { date: yesterday, bots: day } });

  let quiet = false;
  if (!aiWeek.length) {
    quiet = true;
    const fresh = await recordEvent(db, {
      siteId: site.id,
      source: "logs",
      type: "no_ai_crawlers",
      payload: { since: weekStart },
      dedupe: `c05-quiet:${site.id}:${yesterday}`,
    });
    if (fresh)
      await e.emit(
        "Lens",
        "finding",
        "No AI crawler (GPTBot, ClaudeBot, PerplexityBot and others) visited in the last 7 days",
        { payload: { since: weekStart } },
      );
  }
  return { date: yesterday, bots: day, ai_quiet_7_days: quiet };
}
