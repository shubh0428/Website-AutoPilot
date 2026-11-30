// Full scan for a connected site: Scout (200 pages) > Lens (20 key pages, every bot user agent) > Radar >
// Doctor (all rules, persisted to pages, snapshots, links, issues, stack and scores) > Strategist (priorities).
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { AgentName, PageCapture, RuleResult, Severity, SiteStack } from "@autopilot/core";
import { comparePriority, priorityScore, SEVERITY_IMPACT, siteHealth } from "@autopilot/core";
import { ALL_RULES_IMPL, fingerprint, ruleById, runRules } from "@autopilot/rules";
import type { JobContext } from "../runtime/context";
import type { Emitter } from "../runtime/emitter";
import { AbortError } from "../runtime/sleep";
import { ToolLog } from "../runtime/tool-log";
import { lens, lensBots, Renderer, urlHash, type LensResult } from "../sense/lens";
import { scout, type ScoutResult } from "../sense/scout";
import { botReadabilityScore, mapLimit, scanIssues, stackOf } from "./scan-common";

const inputSchema = z.object({ maxPages: z.number().int().min(1).max(1000).optional() }).passthrough();

const FULL_MAX_PAGES = 200;
const FULL_KEY_PAGES = 20;
const UPLOAD_CONCURRENCY = 8;
const INSERT_CHUNK = 500;

const last = <T>() => Annotation<T | null>({ reducer: (_a, b) => b, default: () => null });

const State = Annotation.Root({
  scout: last<ScoutResult>(),
  lens: last<LensResult>(),
  results: last<RuleResult[]>(),
  persisted: last<PersistSummary>(),
  priorities: last<Priority[]>(),
});

interface PersistSummary {
  pages: number;
  snapshots: number;
  links: number;
  issuesFound: number;
  newIssues: number;
  regressed: number;
  fixed: number;
  botReadability: number | null;
  siteHealth: number | null;
  rulesTested: number;
  rulesPassed: number;
}

interface Priority {
  issueId: string;
  ruleId: string;
  titlePlain: string;
  pageUrl: string | null;
  score: number;
}

/** Today's date (YYYY-MM-DD) in the site's time zone. */
function siteToday(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export async function fullScanGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const site = ctx.site;
  const e: Emitter | null = ctx.emitter;
  if (!site || !e) throw new Error("A full scan needs a site");
  const input = inputSchema.parse(ctx.msg.input);
  const { db, signal } = ctx;
  const startedAt = Date.now();
  const renderer = new Renderer();
  const bots = lensBots("full");
  const tools = new ToolLog(e, "Scout");
  let current: AgentName = "Conductor";

  const { data: crawlRow, error: crawlErr } = await db
    .from("crawls")
    .insert({ site_id: site.id, kind: "full", status: "running", started_at: new Date().toISOString() })
    .select("id")
    .single();
  if (crawlErr || !crawlRow) throw new Error(`Could not start the crawl: ${crawlErr?.message ?? "no row"}`);
  const crawlId = String(crawlRow.id);

  const persist = async (s: {
    scout: ScoutResult;
    lens: LensResult;
    results: RuleResult[];
  }): Promise<PersistSummary> => {
    const { crawl, links } = s.scout;
    const now = new Date().toISOString();

    // Pages
    const pageRows = crawl.pages.map((p) => ({
      site_id: site.id,
      url: p.url,
      path: p.path,
      page_type: p.pageType,
      status_code: p.status,
      indexable:
        p.status >= 200 &&
        p.status < 300 &&
        !/noindex/i.test(`${p.raw.metaRobots ?? ""} ${p.raw.headers["x-robots-tag"] ?? ""}`),
      inbound_links: p.inboundInternalLinks,
      depth: p.depth >= 0 ? p.depth : null,
      last_seen_at: now,
    }));
    const pageIdByUrl = new Map<string, string>();
    for (const batch of chunks(pageRows, INSERT_CHUNK)) {
      const { data, error } = await db
        .from("pages")
        .upsert(batch, { onConflict: "site_id,url" })
        .select("id, url");
      if (error) throw new Error(`pages upsert failed: ${error.message}`);
      for (const row of data ?? []) pageIdByUrl.set(String(row.url), String(row.id));
    }
    await e.emit("Doctor", "thought_summary", `Saved ${pageRows.length} pages`);

    // Snapshots: one row per capture, the HTML in Storage.
    const captures: { pageId: string; cap: PageCapture }[] = [];
    for (const p of crawl.pages) {
      const pageId = pageIdByUrl.get(p.url);
      if (!pageId) continue;
      captures.push({ pageId, cap: p.raw });
      if (p.rendered) captures.push({ pageId, cap: p.rendered });
      for (const cap of Object.values(p.bots ?? {})) if (cap) captures.push({ pageId, cap });
    }
    const snapshotRows = await mapLimit(captures, UPLOAD_CONCURRENCY, async ({ pageId, cap }) => {
      const path = `${site.id}/${crawlId}/${urlHash(cap.url)}-${cap.ua}-${cap.mode}.html`;
      await ctx.storage.put("snapshots", path, cap.html, "text/html; charset=utf-8");
      return {
        site_id: site.id,
        page_id: pageId,
        crawl_id: crawlId,
        ua: cap.ua,
        mode: cap.mode,
        raw_html_path: cap.mode === "raw" ? path : null,
        rendered_html_path: cap.mode === "rendered" ? path : null,
        title: cap.title,
        meta_description: cap.metaDescription,
        h1: cap.h1,
        word_count: cap.wordCount,
        jsonld: cap.jsonld,
        links_out: cap.links.length,
        screenshot_path: cap.screenshotPath ?? null,
        lighthouse: cap.lighthouse ?? null,
        axe: cap.axeViolations ?? null,
      };
    });
    for (const batch of chunks(snapshotRows, INSERT_CHUNK)) {
      const { error } = await db.from("page_snapshots").insert(batch);
      if (error) throw new Error(`page_snapshots insert failed: ${error.message}`);
    }

    // Links: the internal link graph (broken ones carry their status).
    const linkRows = links
      .filter((l) => l.internal)
      .map((l) => ({
        site_id: site.id,
        crawl_id: crawlId,
        from_page_id: pageIdByUrl.get(l.from) ?? null,
        to_url: l.to,
        status_code: l.status,
        internal: true,
      }));
    for (const batch of chunks(linkRows, INSERT_CHUNK)) {
      const { error } = await db.from("links").insert(batch);
      if (error) throw new Error(`links insert failed: ${error.message}`);
    }

    // Issues: upsert by fingerprint; tested rules close what is gone, fixed issues that return regress.
    const found = scanIssues(s.results, ALL_RULES_IMPL);
    const { data: existing, error: exErr } = await db
      .from("issues")
      .select("id, fingerprint, rule_id, status")
      .eq("site_id", site.id);
    if (exErr) throw new Error(`issues read failed: ${exErr.message}`);
    const byFp = new Map((existing ?? []).map((i) => [String(i.fingerprint), i]));
    const seenFp = new Set<string>();
    const issueRows: Record<string, unknown>[] = [];
    const fresh: { ruleId: string; titlePlain: string; severity: Severity }[] = [];
    let regressed = 0;
    for (const issue of found) {
      const fp = fingerprint(issue.ruleId, issue.pageUrl, issue.titlePlain);
      if (seenFp.has(fp)) continue;
      seenFp.add(fp);
      const prev = byFp.get(fp);
      let status = prev ? String(prev.status) : "open";
      if (status === "fixed") {
        status = "regressed";
        regressed++;
      }
      if (!prev) fresh.push(issue);
      issueRows.push({
        site_id: site.id,
        rule_id: issue.ruleId,
        page_id: issue.pageUrl ? (pageIdByUrl.get(issue.pageUrl) ?? null) : null,
        page_url: issue.pageUrl ?? null,
        fingerprint: fp,
        severity: issue.severity,
        title_plain: issue.titlePlain,
        evidence: issue.evidence,
        verified: issue.evidence.verified,
        status,
        owner_agent: ruleById(issue.ruleId)?.owners[0] ?? "Doctor",
        last_seen_at: now,
      });
    }
    for (const batch of chunks(issueRows, INSERT_CHUNK)) {
      const { error } = await db.from("issues").upsert(batch, { onConflict: "site_id,fingerprint" });
      if (error) throw new Error(`issues upsert failed: ${error.message}`);
    }
    const testedRules = new Set(s.results.filter((r) => r.tested).map((r) => r.ruleId));
    const gone = (existing ?? [])
      .filter(
        (i) =>
          testedRules.has(String(i.rule_id)) &&
          !seenFp.has(String(i.fingerprint)) &&
          (i.status === "open" || i.status === "regressed"),
      )
      .map((i) => String(i.id));
    for (const batch of chunks(gone, INSERT_CHUNK)) {
      const { error } = await db
        .from("issues")
        .update({ status: "fixed" })
        .eq("site_id", site.id)
        .in("id", batch);
      if (error) throw new Error(`issues update failed: ${error.message}`);
    }
    for (const f of fresh)
      await e.emit("Doctor", "finding", f.titlePlain, {
        foundDelta: 1,
        payload: { ruleId: f.ruleId, severity: f.severity },
      });

    // Stack: a stack the owner confirmed is never overwritten.
    const stack: SiteStack & { evidence: Record<string, string> } = stackOf(crawl, s.lens.networkHosts);
    const { data: stackRow } = await db
      .from("site_stack")
      .select("confirmed")
      .eq("site_id", site.id)
      .maybeSingle();
    if (!stackRow?.confirmed) {
      const { error } = await db.from("site_stack").upsert(
        {
          site_id: site.id,
          host: stack.host,
          framework: stack.framework,
          cms: stack.cms,
          database: stack.database,
          builder: stack.builder,
          cdn: stack.cdn,
          confidence: stack.confidence,
          evidence: stack.evidence,
        },
        { onConflict: "site_id" },
      );
      if (error) throw new Error(`site_stack upsert failed: ${error.message}`);
    }

    // Scores for today; the first row for a site is the baseline.
    const health = siteHealth(s.results);
    const readability = botReadabilityScore(crawl, s.lens.keyPages, bots);
    const today = siteToday(site.timezone);
    const { count: earlier } = await db
      .from("scores_daily")
      .select("id", { count: "exact", head: true })
      .eq("site_id", site.id)
      .neq("date", today);
    const { error: scoreErr } = await db.from("scores_daily").upsert(
      {
        site_id: site.id,
        date: today,
        bot_readability: readability,
        site_health: health.score,
        is_baseline: (earlier ?? 0) === 0,
      },
      { onConflict: "site_id,date" },
    );
    if (scoreErr) throw new Error(`scores_daily upsert failed: ${scoreErr.message}`);

    return {
      pages: pageRows.length,
      snapshots: snapshotRows.length,
      links: linkRows.length,
      issuesFound: issueRows.length,
      newIssues: fresh.length,
      regressed,
      fixed: gone.length,
      botReadability: readability,
      siteHealth: health.score,
      rulesTested: health.tested,
      rulesPassed: health.passed,
    };
  };

  const graph = new StateGraph(State)
    .addNode("Scout", async () => {
      current = "Scout";
      const maxPages = input.maxPages ?? FULL_MAX_PAGES;
      await e.status("Scout", "working", "Reading robots.txt, sitemaps and links", { progress: 0 });
      const res = await scout({
        siteUrl: site.url,
        maxPages,
        maxExternalLinkChecks: 30,
        signal,
        toolLog: tools,
        onProgress: (done, total, url) =>
          e.emit(
            "Scout",
            "thought_summary",
            `Read ${done} of up to ${total} pages, last ${new URL(url).pathname}`,
            {
              progress: done / total,
            },
          ),
      });
      await e.status("Scout", "idle", `Done: ${res.crawl.pages.length} pages found`, {
        progress: 1,
        payload: { phase: "done" },
      });
      await e.handoff("Scout", "Lens", `Scout handed ${res.crawl.pages.length} pages to Lens`);
      return { scout: res };
    })
    .addNode("Lens", async (s) => {
      current = "Lens";
      await e.status("Lens", "working", "Comparing what people, Google and AI bots see", { progress: 0 });
      const res = await lens({
        crawl: s.scout!.crawl,
        extraKeyPages: FULL_KEY_PAGES - 1,
        bots,
        renderer,
        signal,
        toolLog: tools,
        screenshot: async (url, jpeg) =>
          ctx.storage.put("screenshots", `${site.id}/${crawlId}/${urlHash(url)}.jpg`, jpeg, "image/jpeg"),
        onProgress: (done, total) =>
          e.emit("Lens", "thought_summary", `Checked ${done} of ${total} page views`, {
            progress: done / total,
          }),
      });
      await e.status("Lens", "idle", `Done: ${res.keyPages.length} key pages checked`, {
        progress: 1,
        payload: { phase: "done" },
      });
      await e.handoff("Lens", "Radar", "Lens handed the key pages on");
      return { lens: res };
    })
    .addNode("Radar", async () => {
      current = "Radar";
      // No Search Console connector yet.
      await e.status("Radar", "blocked", "Connect Search Console to see clicks and rankings", {
        blockedBy: "gsc",
      });
      await e.handoff("Radar", "Doctor", "Doctor takes over");
      return {};
    })
    .addNode("Doctor", async (s) => {
      current = "Doctor";
      await e.status("Doctor", "working", "Checking every page against the problem library", { progress: 0 });
      const crawl = s.scout!.crawl;
      const stack = stackOf(crawl, s.lens!.networkHosts);
      const { data: facts } = await db
        .from("facts")
        .select("key, value, source_url, confirmed")
        .eq("site_id", site.id);
      const results = await runRules(ALL_RULES_IMPL, {
        site,
        stack,
        crawl,
        facts: (facts ?? []).map((f) => ({
          key: String(f.key),
          value: f.value as unknown,
          sourceUrl: (f.source_url as string | null) ?? undefined,
          confirmed: Boolean(f.confirmed),
        })),
      });
      await e.emit("Doctor", "thought_summary", `Ran ${results.length} checks, saving what was found`, {
        progress: 0.5,
      });
      const persisted = await persist({ scout: s.scout!, lens: s.lens!, results });
      await e.status(
        "Doctor",
        "idle",
        `Done: ${persisted.issuesFound} problems, ${persisted.newIssues} new`,
        {
          progress: 1,
          payload: { phase: "done", ...persisted },
        },
      );
      await e.handoff(
        "Doctor",
        "Strategist",
        `Doctor handed ${persisted.issuesFound} problems to Strategist`,
      );
      return { results, persisted };
    })
    .addNode("Strategist", async () => {
      current = "Strategist";
      await e.status("Strategist", "thinking", "Ordering the open problems by value", { progress: 0 });
      const { data: open, error } = await db
        .from("issues")
        .select("id, rule_id, severity, verified, title_plain, page_url")
        .eq("site_id", site.id)
        .in("status", ["open", "regressed"]);
      if (error) throw new Error(`issues read failed: ${error.message}`);
      const ranked = (open ?? [])
        .map((i) => {
          const p = {
            impact: SEVERITY_IMPACT[i.severity as Severity] ?? 1,
            confidence: i.verified ? 1 : 0.6,
            effort: 2,
            tier: ruleById(String(i.rule_id))?.defaultTier ?? "amber",
          };
          return { i, p };
        })
        .sort((a, b) => comparePriority(a.p, b.p))
        .slice(0, 10)
        .map(({ i, p }) => ({
          issueId: String(i.id),
          ruleId: String(i.rule_id),
          titlePlain: String(i.title_plain),
          pageUrl: (i.page_url as string | null) ?? null,
          score: Math.round(priorityScore(p) * 100) / 100,
        }));
      await e.status("Strategist", "idle", `Done: top ${ranked.length} problems ordered`, {
        progress: 1,
        payload: { phase: "done" },
      });
      return { priorities: ranked };
    })
    .addEdge(START, "Scout")
    .addEdge("Scout", "Lens")
    .addEdge("Lens", "Radar")
    .addEdge("Radar", "Doctor")
    .addEdge("Doctor", "Strategist")
    .addEdge("Strategist", END)
    .compile();

  try {
    await e.status("Conductor", "working", "Running a full scan", { progress: 0.1 });
    await e.handoff("Conductor", "Scout", "Conductor handed the full scan to Scout");
    const state = await graph.invoke({}, { signal });
    const persisted = state.persisted!;
    const durationMs = Date.now() - startedAt;
    await db
      .from("crawls")
      .update({
        status: "succeeded",
        finished_at: new Date().toISOString(),
        stats: { ...persisted, durationMs, keyPages: state.lens?.keyPages.length ?? 0 },
      })
      .eq("id", crawlId)
      .eq("site_id", site.id);
    await e.status("Conductor", "idle", `Done: full scan finished, ${persisted.newIssues} new problems`, {
      payload: { phase: "done" },
    });
    // Ledger reads the fresh snapshots for facts and contradictions (R019, R020).
    await db.rpc("request_job", {
      _site: site.id,
      _job_type: "ledger",
      _input: { crawl_id: crawlId },
      _idempotency_key: `ledger-${crawlId}`,
    });
    return { crawlId, durationMs, ...persisted, priorities: state.priorities ?? [] };
  } catch (err) {
    const cancelled = err instanceof AbortError || signal.aborted;
    await db
      .from("crawls")
      .update({
        status: cancelled ? "cancelled" : "failed",
        finished_at: new Date().toISOString(),
        stats: { error: (err as Error).message.slice(0, 300), durationMs: Date.now() - startedAt },
      })
      .eq("id", crawlId)
      .eq("site_id", site.id);
    if (current !== "Conductor")
      await e
        .status(
          current,
          cancelled ? "idle" : "error",
          cancelled ? "Stopped by the kill switch" : "This step failed",
        )
        .catch(() => undefined);
    throw err;
  } finally {
    await tools.flush();
    await renderer.close();
  }
}
