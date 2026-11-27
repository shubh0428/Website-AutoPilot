// Free scan (spec section 24, DECISIONS D11): Scout (25 pages) > Lens (home + 4) > Oracle mini panel >
// Doctor (FREE_SCAN_RULE_IDS) > scores, written to free_scans.result. Progress goes out over Realtime Broadcast.
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { FreeScanResult, RuleResult, Site } from "@autopilot/core";
import { FREE_SCAN, siteHealth } from "@autopilot/core";
import { FREE_SCAN_RULE_IDS, runRules } from "@autopilot/rules";
import type { JobContext } from "../runtime/context";
import { BroadcastReporter } from "../runtime/broadcast";
import { RetryableError } from "../runtime/sleep";
import { env } from "../env";
import { lens, lensBots, Renderer, type LensResult } from "../sense/lens";
import { scout, type ScoutResult } from "../sense/scout";
import { botReadabilityScore, botView, rulesFor, scanIssues, stackOf } from "./scan-common";

const inputSchema = z.object({ scan_id: z.string().uuid(), url: z.string().url() });

const NO_AI_REASON = "AI answers were not checked: no AI assistant key is connected yet.";

/** A stand in Site for rules: free scans have no site row. */
function siteFromUrl(url: string): Site {
  const u = new URL(url);
  return {
    id: "00000000-0000-0000-0000-000000000000",
    orgId: "00000000-0000-0000-0000-000000000000",
    url: u.toString(),
    domain: u.hostname.replace(/^www\./, ""),
    name: u.hostname,
    status: "scanning",
    autopilotEnabled: false,
    killSwitch: false,
    timezone: "UTC",
    language: "en",
    niche: null,
    approvalMode: "strict",
    trustMonthStarted: null,
  };
}

const last = <T>() => Annotation<T | null>({ reducer: (_a, b) => b, default: () => null });

const State = Annotation.Root({
  scout: last<ScoutResult>(),
  lens: last<LensResult>(),
  ai: last<FreeScanResult["ai"]>(),
  result: last<FreeScanResult>(),
});

export async function freeScanGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { scan_id: scanId, url } = inputSchema.parse(ctx.msg.input);
  const startedAt = Date.now();
  const { signal } = ctx;
  const r = new BroadcastReporter(ctx.db, scanId);
  const renderer = new Renderer();
  const bots = lensBots("free");
  let current: "Scout" | "Lens" | "Oracle" | "Doctor" = "Scout";

  const setScan = async (patch: Record<string, unknown>) => {
    const { error } = await ctx.db.from("free_scans").update(patch).eq("id", scanId);
    if (error) throw new Error(`free_scans update failed: ${error.message}`);
  };

  const graph = new StateGraph(State)
    .addNode("Scout", async () => {
      current = "Scout";
      await r.status("Scout", "working", "Reading robots.txt, sitemaps and links", { progress: 0 });
      const res = await scout({
        siteUrl: url,
        maxPages: FREE_SCAN.maxPages,
        signal,
        onProgress: (done, total) =>
          r.emit("Scout", "thought_summary", `Read ${done} of up to ${total} pages`, {
            progress: done / total,
          }),
      });
      await r.status("Scout", "idle", `Done: ${res.crawl.pages.length} pages found`, { progress: 1 });
      await r.handoff("Scout", "Lens", `Scout handed ${res.crawl.pages.length} pages to Lens`);
      return { scout: res };
    })
    .addNode("Lens", async (s) => {
      current = "Lens";
      const crawl = s.scout!.crawl;
      await r.status("Lens", "working", "Comparing what people, Google and AI bots see", { progress: 0 });
      const res = await lens({
        crawl,
        extraKeyPages: FREE_SCAN.keyPages - 1,
        bots,
        renderer,
        signal,
        onProgress: (done, total) =>
          r.emit("Lens", "thought_summary", `Checked ${done} of ${total} page views`, {
            progress: done / total,
          }),
      });
      await r.status("Lens", "idle", `Done: ${res.keyPages.length} key pages checked`, { progress: 1 });
      await r.handoff("Lens", "Oracle", "Lens handed the key pages to Oracle");
      return { lens: res };
    })
    .addNode("Oracle", async () => {
      current = "Oracle";
      // No Oracle implementation yet (P5). Never invent an AI answer.
      const hasKey = Boolean(process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY);
      const reasonPlain = hasKey && !env.llmMock ? "AI answers were not checked in this scan." : NO_AI_REASON;
      await r.status("Oracle", "blocked", reasonPlain, { blockedBy: "ai_key" });
      await r.handoff("Oracle", "Doctor", "Doctor takes over");
      return { ai: { status: "not_run", reasonPlain } satisfies FreeScanResult["ai"] };
    })
    .addNode("Doctor", async (s) => {
      current = "Doctor";
      const crawl = s.scout!.crawl;
      const keyPages = s.lens!.keyPages;
      await r.status("Doctor", "working", "Checking the pages against the problem library", { progress: 0 });
      const { rules } = rulesFor(FREE_SCAN_RULE_IDS);
      const stack = stackOf(crawl, s.lens!.networkHosts);
      const results: RuleResult[] = await runRules(rules, {
        site: siteFromUrl(crawl.siteUrl),
        stack,
        crawl,
        facts: [],
      });
      const issues = scanIssues(results, rules);
      const health = siteHealth(results);
      const { confirmed: _confirmed, ...stackOut } = stack;
      const result: FreeScanResult = {
        url,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt,
        pagesScanned: crawl.pages.length,
        scores: {
          botReadability: botReadabilityScore(crawl, keyPages, bots),
          siteHealth: health.score,
          rulesPassed: health.passed,
          rulesTested: health.tested,
        },
        botView: botView(crawl, keyPages, bots),
        issues,
        topIssues: issues.slice(0, 5),
        stack: stackOut,
        ai: s.ai ?? { status: "not_run", reasonPlain: NO_AI_REASON },
      };
      await r.status("Doctor", "idle", `Done: ${issues.length} problems found`, { progress: 1 });
      return { result };
    })
    .addEdge(START, "Scout")
    .addEdge("Scout", "Lens")
    .addEdge("Lens", "Oracle")
    .addEdge("Oracle", "Doctor")
    .addEdge("Doctor", END)
    .compile();

  try {
    await setScan({ status: "running" });
    const state = await graph.invoke({}, { signal });
    const result = state.result!;
    await setScan({ status: "succeeded", result });
    await r.done("succeeded");
    return { scanId, pagesScanned: result.pagesScanned, durationMs: result.durationMs };
  } catch (err) {
    await r.status(current, "error", "The scan could not finish this step").catch(() => undefined);
    await setScan({ status: "failed" }).catch(() => undefined);
    await r.done("failed");
    // The visitor already saw "failed"; a silent retry would contradict it, so network errors are final here.
    if (err instanceof RetryableError) throw new Error(err.message, { cause: err });
    throw err;
  } finally {
    await renderer.close();
  }
}
