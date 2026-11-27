// Title experiments (C16), daily. Pages with at least 200 impressions and a click rate below the site median
// over 28 days get one new title through the normal change path (Green). After 28 live days the click rate
// before and after is compared: the winner stays, otherwise the old title comes back through the change path.
import {
  fitText,
  fileForPath,
  projectKind,
  setHtmlTitle,
  setNextMetadata,
  type FixDraft,
} from "@autopilot/agents";
import {
  decideExperiment,
  parseTitle,
  pickTitleCandidates,
  templateTitle,
  titleVariantRequest,
  type GscRow,
} from "@autopilot/agents/build/index";
import { RULE_META_BY_ID, isPrivatePath } from "@autopilot/rules";
import { flag } from "../../env";
import type { JobContext } from "../../runtime/context";
import { Renderer } from "../../sense/lens";
import { NotConnectedError, platformFor, type SitePlatform } from "../../ship/platform";
import { proposeCodeChange } from "./change-path";

const DAY_MS = 86_400_000;
/** A page gets at most one experiment per 56 days (28 running, 28 resting). */
const COOLDOWN_DAYS = 56;

interface Variant {
  old: string;
  new: string;
  page: string;
  fix_id: string;
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

async function sourceFor(platform: SitePlatform, url: string) {
  const base = await platform.github.defaultBranch(platform.repo);
  const files = await platform.github.listFiles(platform.repo, base);
  const kind = projectKind(files);
  const file = fileForPath(kind, files, new URL(url).pathname);
  const src = file ? await platform.github.readFile(platform.repo, file, base) : null;
  return { kind, file, src };
}

function withTitle(kind: string, src: string, title: string): string | null {
  if (kind === "static") return setHtmlTitle(src, title);
  if (kind === "next-app" || kind === "next-pages") return setNextMetadata(src, { title });
  return null;
}

function currentTitle(kind: string, src: string): string | null {
  if (kind === "static") return src.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? null;
  return src.match(/\btitle:\s*["'`]([^"'`]+)["'`]/)?.[1]?.trim() ?? null;
}

export async function experimentJob(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("experiment needs a site");
  const now = new Date();
  await e.status("Scribe", "thinking", "Checking title experiments");
  let platform: SitePlatform | null = null;
  const getPlatform = async () => (platform ??= await platformFor(db, site.id));
  const renderer = new Renderer();
  try {
    const finished = await finishRunning(ctx, now, getPlatform, renderer);
    const started = await startNew(ctx, now, getPlatform, renderer);
    return { finished, started };
  } catch (err) {
    if (!(err instanceof NotConnectedError)) throw err;
    await e.status("Courier", "blocked", err.message, { blockedBy: err.connection });
    return { blocked: err.connection };
  } finally {
    await renderer.close();
  }
}

async function finishRunning(
  ctx: JobContext,
  now: Date,
  getPlatform: () => Promise<SitePlatform>,
  renderer: Renderer,
) {
  const { db, site } = ctx;
  const e = ctx.emitter!; // checked by experimentJob
  const { data: running } = await db
    .from("experiments")
    .select("id, page_id, variant, started_at")
    .eq("site_id", site!.id)
    .eq("kind", "title")
    .is("ended_at", null);
  const out: { id: string; kept: boolean | null }[] = [];
  for (const exp of running ?? []) {
    const v: Variant = exp.variant;
    const { data: fix } = await db.from("fixes").select("status, live_at").eq("id", v.fix_id).maybeSingle();
    if (!fix || fix.status === "failed" || fix.status === "rolled_back") {
      await db
        .from("experiments")
        .update({
          ended_at: now.toISOString(),
          result: {
            ctrBefore: null,
            ctrAfter: null,
            kept: false,
            reasonPlain: "The new title never went live, so there is nothing to measure",
          },
        })
        .eq("id", exp.id);
      out.push({ id: exp.id, kept: false });
      continue;
    }
    if (fix.status !== "live") continue;
    const startedAt = new Date(fix.live_at ?? exp.started_at);
    const from = new Date(startedAt.getTime() - 28 * DAY_MS).toISOString().slice(0, 10);
    const { data: rows } = await db
      .from("gsc_daily")
      .select("date, page, clicks, impressions")
      .eq("site_id", site!.id)
      .eq("page", v.page)
      .gte("date", from)
      .limit(20_000);
    const d = decideExperiment({ page: v.page, startedAt, now, rows: (rows ?? []) as GscRow[] });
    if (d.action === "wait") continue;
    const result: Record<string, unknown> = {
      ctrBefore: d.ctrBefore,
      ctrAfter: d.ctrAfter,
      kept: d.kept,
      impressionsBefore: d.impressionsBefore,
      impressionsAfter: d.impressionsAfter,
    };
    if (d.action === "revert") {
      const platform = await getPlatform();
      const { kind, file, src } = await sourceFor(platform, v.page);
      const next = file && src ? withTitle(kind, src, v.old) : null;
      if (next && file && next !== src) {
        const path = new URL(v.page).pathname;
        const draft: FixDraft = {
          agent: "Scribe",
          ruleId: "R011",
          ruleName: "Title experiment",
          tier: "green",
          titlePlain: `Bring back the old search title on ${path === "/" ? "the home page" : path}`,
          whyPlain: `The new title did not win: ${d.ctrAfter === null ? "too few people saw it" : `${pct(d.ctrAfter)} of searchers clicked after the change`} against ${d.ctrBefore === null ? "no data" : pct(d.ctrBefore)} before. The old title "${v.old}" comes back.`,
          files: [{ path: file, content: next }],
        };
        const res = await proposeCodeChange(ctx, platform, renderer, {
          draft,
          issueId: null,
          evidence: { urls: [v.page], verified: true },
          expectVisualChange: false,
          payload: { experiment_id: exp.id },
        });
        result.revert_fix_id = res.fixId;
      }
    }
    await db.from("experiments").update({ ended_at: now.toISOString(), result }).eq("id", exp.id);
    await e.emit(
      "Scribe",
      "metric",
      d.kept
        ? `Title experiment won: clicks went from ${pct(d.ctrBefore ?? 0)} to ${pct(d.ctrAfter ?? 0)}, the new title stays`
        : "Title experiment did not win, the old title comes back",
      { payload: { experiment_id: exp.id, ...result } },
    );
    out.push({ id: exp.id, kept: d.kept });
  }
  return out;
}

async function startNew(
  ctx: JobContext,
  now: Date,
  getPlatform: () => Promise<SitePlatform>,
  renderer: Renderer,
) {
  const { db, site } = ctx;
  const e = ctx.emitter!; // checked by experimentJob
  const host = new URL(site!.url).host;
  const since = new Date(now.getTime() - 28 * DAY_MS).toISOString().slice(0, 10);
  const { data: gsc } = await db
    .from("gsc_daily")
    .select("date, page, clicks, impressions")
    .eq("site_id", site!.id)
    .gte("date", since)
    .limit(50_000);
  const rows = ((gsc ?? []) as GscRow[]).filter((r) => {
    try {
      return new URL(r.page).host === host && !isPrivatePath(r.page);
    } catch {
      return false;
    }
  });
  const { data: recent } = await db
    .from("experiments")
    .select("variant, ended_at, started_at")
    .eq("site_id", site!.id)
    .eq("kind", "title");
  const cooldown = now.getTime() - COOLDOWN_DAYS * DAY_MS;
  const exclude = (recent ?? [])
    .filter((x) => !x.ended_at || Date.parse(x.started_at) > cooldown)
    .map((x): string => x.variant?.page);
  const { candidates, medianCtr } = pickTitleCandidates(rows, now, { exclude, limit: 1 });
  const pick = candidates[0];
  if (!pick) {
    await e.status(
      "Scribe",
      "idle",
      rows.length
        ? "No page needs a title experiment right now"
        : "Title experiments need Search Console data first",
      { payload: { phase: "done" } },
    );
    return null;
  }
  if (ctx.llm.mid.model.startsWith("mock:") && !flag("TITLE_EXPERIMENT_ALLOW_MOCK")) {
    await e.status("Scribe", "blocked", "Scribe needs an AI key to write title experiments", {
      blockedBy: "anthropic",
      payload: { page: pick.page },
    });
    return null;
  }
  const platform = await getPlatform();
  const { kind, file, src } = await sourceFor(platform, pick.page);
  const old = src ? currentTitle(kind, src) : null;
  if (!file || !src || !old) {
    await e.status("Scribe", "idle", `No source file with a title found for ${new URL(pick.page).pathname}`, {
      payload: { phase: "done" },
    });
    return null;
  }
  const [{ data: facts }, { data: kit }, { data: page }] = await Promise.all([
    db
      .from("facts")
      .select("value")
      .eq("site_id", site!.id)
      .eq("key", "brand_name")
      .eq("confirmed", true)
      .maybeSingle(),
    db.from("brand_kits").select("banned_claims").eq("site_id", site!.id).maybeSingle(),
    db.from("pages").select("id").eq("site_id", site!.id).eq("url", pick.page).maybeSingle(),
  ]);
  const brand = typeof facts?.value === "string" ? facts.value : site!.name;
  const h1 = src
    .match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    ?.replace(/<[^>]+>/g, "")
    .trim();
  const topic = h1 || old;
  await e.status("Scribe", "working", `Writing a new title for ${new URL(pick.page).pathname}`, {
    progress: 0.3,
  });
  const req = titleVariantRequest({
    brand,
    topic,
    currentTitle: old,
    bannedClaims: kit?.banned_claims ?? [],
  });
  const res = await ctx.llm.mid.complete(req, ctx.signal);
  const written = parseTitle(res.text);
  const title = written ? fitText(written, 30, 60) : templateTitle(topic, brand, old);
  const next = title && title.toLowerCase() !== old.toLowerCase() ? withTitle(kind, src, title) : null;
  if (!title || !next) {
    await e.status("Scribe", "idle", "No better title to test on this page", { payload: { phase: "done" } });
    return null;
  }
  const path = new URL(pick.page).pathname;
  const draft: FixDraft = {
    agent: "Scribe",
    ruleId: "R011",
    ruleName: RULE_META_BY_ID.R011?.name ?? "Title experiment",
    tier: "green",
    titlePlain: `Test a new search title on ${path === "/" ? "the home page" : path}`,
    whyPlain: `Google showed this page ${pick.impressions} times in 28 days, but only ${pct(pick.ctr)} of searchers clicked, below your typical page (${pct(medianCtr)}). Scribe will test "${title}" for 28 days and keep it only if more people click.`,
    files: [{ path: file, content: next }],
  };
  const res2 = await proposeCodeChange(ctx, platform, renderer, {
    draft,
    issueId: null,
    evidence: {
      urls: [pick.page],
      numbers: { impressions: pick.impressions, ctr: pick.ctr, medianCtr },
      verified: true,
    },
    expectVisualChange: false,
    payload: { experiment: "title" },
  });
  if (res2.outcome === "judge_failed") return null;
  const variant: Variant = { old, new: title, page: pick.page, fix_id: res2.fixId };
  const { data: exp } = await db
    .from("experiments")
    .insert({
      site_id: site!.id,
      kind: "title",
      page_id: page?.id ?? null,
      variant,
      started_at: now.toISOString(),
    })
    .select("id")
    .single();
  await e.status("Scribe", "idle", `Title experiment started on ${path}`, {
    payload: { phase: "done", experiment_id: exp?.id, fix_id: res2.fixId },
  });
  return { experiment_id: exp?.id ?? null, fix_id: res2.fixId, page: pick.page, variant };
}
