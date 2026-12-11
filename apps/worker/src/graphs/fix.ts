// fix graph (spec section 22): Strategist picks an issue > owner Fix agent drafts the change >
// connector.applyChange (branch, PR, preview) > Judge on the preview > approval gate or straight to publish.
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { AgentName, Evidence, Fact, Tier } from "@autopilot/core";
import { stripDashes } from "@autopilot/core";
import { SEVERITY_IMPACT, TIER_LABEL, comparePriority, effectiveTier, needsApproval } from "@autopilot/core";
import {
  FIXERS,
  NeedsCodingAgentError,
  judge,
  shouldPropose,
  type FixDraft,
  type FixInput,
  type JudgeReport,
} from "@autopilot/agents";
import { loadVoiceHistory } from "./growth/voice";
import { RULE_META_BY_ID, isPrivatePath } from "@autopilot/rules";
import type { JobContext } from "../runtime/context";
import { Renderer } from "../sense/lens";
import { fetchText, measurePage, visualDiff } from "../ship/measure";
import { NotConnectedError, platformFor, type SitePlatform } from "../ship/platform";
import { notifyApprovers } from "../ship/notify";
import { shrinkImage } from "../ship/images";
import { changeHash } from "../ship/change-hash";
import { MAX_FILES, proposeChange } from "../ship/coding-agent";
import { componentsForPage } from "../ship/component-for-page";
import { withdrawRejectedChange } from "../ship/withdraw";
import { changeCode, ToolLog, withToolLog } from "../runtime/tool-log";

interface IssueRow {
  id: string;
  rule_id: string;
  title_plain: string;
  page_url: string | null;
  evidence: FixInput["issue"]["evidence"];
  severity: keyof typeof SEVERITY_IMPACT;
  verified: boolean;
  status: string;
}

/** URL path a changed file is served at (static sites); config files are checked on the home page. */
export function pathForFile(file: string): string {
  if (/(^|\/)index\.html$/.test(file))
    return `/${file.replace(/(^public\/)|(index\.html$)/g, "").replace(/\/$/, "")}`.replace(/^\/$/, "/");
  if (file.endsWith(".html")) return `/${file.replace(/^public\//, "").replace(/\.html$/, "")}`;
  return "/";
}

const State = Annotation.Root({
  issue: Annotation<IssueRow | null>(),
  draft: Annotation<FixDraft | null>(),
  tier: Annotation<Tier>(),
  fixId: Annotation<string | null>(),
  draftRef: Annotation<string | null>(),
  previewUrl: Annotation<string | null>(),
  report: Annotation<JudgeReport | null>(),
  outcome: Annotation<string>(),
});
type S = typeof State.State;


/**
 * Hands a problem the templates cannot do to the coding agent, and turns what comes back into an
 * ordinary draft.
 *
 * Returns null when the agent says it cannot be done in the files it was given, which is a real
 * answer: it marks the problems that still need a person rather than hiding them.
 */
async function tryCodingAgent(
  ctx: JobContext,
  issue: { id: string; rule_id: string; title_plain: string; page_url: string | null; evidence: Evidence },
  platform: SitePlatform,
  base: string,
  whyTemplateFailed: string,
  agent: AgentName,
): Promise<FixDraft | null> {
  if (ctx.llm.mid.model.startsWith("mock:")) throw new Error("no model is configured");
  const files = await platform.github.listFiles(platform.repo, base);
  const path = (() => {
    try {
      return new URL(issue.page_url ?? "/", "https://placeholder.invalid").pathname;
    } catch {
      return "/";
    }
  })();
  const read = (p: string) => platform.github.readFile(platform.repo, p, base);
  const candidates = await componentsForPage(path, files, read);
  if (!candidates.length) throw new Error(`no source file could be found for ${path}`);

  const sources: { path: string; source: string }[] = [];
  for (const c of candidates.slice(0, MAX_FILES)) {
    const source = await read(c.path);
    if (source) sources.push({ path: c.path, source });
  }
  const result = await proposeChange(
    ctx.llm.mid,
    {
      ruleId: issue.rule_id,
      problemPlain: issue.title_plain,
      pagePath: path,
      evidence: [
        whyTemplateFailed,
        ...(issue.evidence?.snippets ?? []).map((s) => `${s.label}: ${s.text}`),
        ...(issue.evidence?.contrast ?? []).map(
          (c) => `${c.selector} is ${c.foreground} on ${c.background}, contrast ${c.ratio ?? "unknown"}`,
        ),
      ],
      files: sources,
    },
    ctx.signal,
  );
  if (!result) return null;
  return {
    agent,
    ruleId: issue.rule_id,
    ruleName: RULE_META_BY_ID[issue.rule_id]?.name ?? issue.rule_id,
    tier: RULE_META_BY_ID[issue.rule_id]?.defaultTier ?? "amber",
    titlePlain: stripDashes(issue.title_plain),
    whyPlain: stripDashes(result.summaryPlain),
    files: [{ path: result.path, content: result.content }],
  };
}

export async function fixGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("fix needs a site");
  const input = ctx.msg.input as { issue_id?: string; testHook?: "bad_change" | "slow_after_release" };
  let platform: SitePlatform | null = null;
  const renderer = new Renderer();
  const tools = new ToolLog(e, "Courier");

  const graph = new StateGraph(State)
    .addNode("pick", async (): Promise<Partial<S>> => {
      await e.status("Strategist", "thinking", "Choosing the next fix");
      let q = db
        .from("issues")
        .select("id, rule_id, title_plain, page_url, evidence, severity, verified, status")
        .eq("site_id", site.id);
      q = input.issue_id ? q.eq("id", input.issue_id) : q.in("status", ["open", "regressed"]);
      const { data } = await q.limit(500);
      // C14 brand voice memory: skip kinds of change the client rejected twice or more in 60 days.
      const history = await loadVoiceHistory(db, site.id);
      const fixAgent = (ruleId: string) =>
        RULE_META_BY_ID[ruleId]?.owners.find((o) =>
          [
            "Gatekeeper",
            "Marker",
            "Cartographer",
            "Scribe",
            "Lantern",
            "Sprinter",
            "Architect",
            "Renderer",
            "Polyglot",
          ].includes(o),
        ) ?? "Gatekeeper";
      // A failed attempt reopens its problem, so without this the next run picks the same problem again
      // and opens another pull request for it. After two failures the problem waits for a person.
      const { data: recentFailures } = await db
        .from("fixes")
        .select("issue_id")
        .eq("site_id", site.id)
        .eq("status", "failed")
        .gt("created_at", new Date(Date.now() - 24 * 3600_000).toISOString());
      const failureCount = new Map<string, number>();
      for (const f of recentFailures ?? [])
        if (f.issue_id) failureCount.set(f.issue_id, (failureCount.get(f.issue_id) ?? 0) + 1);
      // Rules the coding agent has to handle are skipped for a day, so a run picks work it can finish
      // instead of stopping on the same problem every time.
      const { data: blockedEvents } = await db
        .from("agent_events")
        .select("payload")
        .eq("site_id", site.id)
        .eq("kind", "status")
        .gt("created_at", new Date(Date.now() - 24 * 3600_000).toISOString())
        .limit(500);
      // Rules that fell through to the coding agent in the last day.
      //
      // Worth skipping only while there is nothing that can act on them. Now that the coding agent
      // exists, skipping them means the one thing able to fix them never sees them, so they are
      // only held back on an automatic run, where there is other work to get on with. Asked about
      // a problem directly, we always try.
      const blockedRules = new Set(
        (blockedEvents ?? [])
          .map((b) => b.payload as { needs_coding_agent?: boolean; rule_id?: string } | null)
          .filter((p) => p?.needs_coding_agent && p.rule_id)
          .map((p) => p!.rule_id!),
      );
      const codingAgentReady = !ctx.llm.mid.model.startsWith("mock:");
      const candidates = ((data ?? []) as IssueRow[]).filter(
        (i) =>
          // A rule with no template is still worth attempting when the coding agent can try it.
          (FIXERS[i.rule_id] || codingAgentReady) &&
          shouldPropose(fixAgent(i.rule_id), "code", history) &&
          (failureCount.get(i.id) ?? 0) < 2 &&
          (input.issue_id ? true : !blockedRules.has(i.rule_id)),
      );
      const ranked = candidates
        .map((i) => ({
          i,
          p: {
            impact: SEVERITY_IMPACT[i.severity],
            confidence: i.verified ? 1 : 0.6,
            effort: 2,
            tier: RULE_META_BY_ID[i.rule_id]?.defaultTier ?? "amber",
          },
        }))
        .sort((a, b) => comparePriority(a.p, b.p));
      const issue = ranked[0]?.i ?? null;
      if (!issue) {
        // "Nothing to fix" was said even when the problem is real and still open, which reads as a
        // clean bill of health. The three reasons are different and only one of them is good news,
        // so each is said plainly and only the first is an idle run.
        const asked = ((data ?? []) as IssueRow[]).filter((i) => !input.issue_id || i.id === input.issue_id);
        const noFixer = asked.filter((i) => !FIXERS[i.rule_id]);
        const waiting = asked.filter((i) => FIXERS[i.rule_id] && blockedRules.has(i.rule_id));
        if (noFixer.length) {
          const rules = [...new Set(noFixer.map((i) => i.rule_id))];
          await e.status(
            "Strategist",
            "blocked",
            input.issue_id
              ? "This problem has no fix written for it yet, so it stays open until one is built"
              : `${noFixer.length} open problems have no fix written for them yet, so they stay open until one is built`,
            { blockedBy: "no_fixer", payload: { rules } },
          );
          return { issue: null, outcome: "no_fixer" };
        }
        if (waiting.length) {
          await e.status(
            "Strategist",
            "blocked",
            "The fix for this needs the coding agent, which is not built yet",
            { blockedBy: "coding_agent", payload: { rules: [...new Set(waiting.map((i) => i.rule_id))] } },
          );
          return { issue: null, outcome: "needs_coding_agent" };
        }
        await e.status(
          "Strategist",
          "idle",
          input.issue_id
            ? "That problem is already handled, so there is nothing to do"
            : "No open problem needs a fix right now",
        );
        return { issue: null, outcome: "nothing_to_fix" };
      }
      await e.status("Strategist", "idle", `Next fix: ${issue.title_plain}`, {
        payload: { issue_id: issue.id },
      });
      return { issue };
    })
    .addNode("write_fix", async (s: S): Promise<Partial<S>> => {
      const issue = s.issue!;
      // A rule with no template goes straight to the coding agent, which is the only thing that can
      // try it, rather than being treated as an error.
      const fixer =
        FIXERS[issue.rule_id] ??
        (async () => {
          throw new NeedsCodingAgentError("no template fix exists for this rule");
        });
      try {
        platform = await platformFor(db, site.id);
      } catch (err) {
        if (err instanceof NotConnectedError) {
          await e.status("Courier", "blocked", err.message, { blockedBy: err.connection });
          return { outcome: "blocked" };
        }
        throw err;
      }
      const owner = (RULE_META_BY_ID[issue.rule_id]?.owners.find((o) =>
        [
          "Gatekeeper",
          "Marker",
          "Cartographer",
          "Scribe",
          "Lantern",
          "Sprinter",
          "Architect",
          "Renderer",
          "Polyglot",
        ].includes(o),
      ) ?? "Gatekeeper") as AgentName;
      await e.handoff("Strategist", owner, `Strategist handed "${issue.title_plain}" to ${owner}`);
      await e.status(owner, "working", "Drafting the fix", { progress: 0.2 });
      const base = await platform.github.defaultBranch(platform.repo);
      const [{ data: facts }, { data: pages }, { data: kit }] = await Promise.all([
        db.from("facts").select("key, value, confirmed, source_url").eq("site_id", site.id),
        db.from("pages").select("id, url, status_code").eq("site_id", site.id).limit(500),
        db.from("brand_kits").select("banned_claims").eq("site_id", site.id).maybeSingle(),
      ]);
      const { data: snaps } = await db
        .from("page_snapshots")
        .select("page_id, title, meta_description, h1, created_at")
        .eq("site_id", site.id)
        .eq("ua", "human")
        .order("created_at", { ascending: false })
        .limit(1000);
      const latest = new Map<
        string,
        { title: string | null; meta_description: string | null; h1: string[] }
      >();
      for (const sn of snaps ?? []) if (!latest.has(sn.page_id)) latest.set(sn.page_id, sn);
      let draft: FixDraft | null;
      try {
        draft = await fixer({
          site,
          issue: {
            id: issue.id,
            ruleId: issue.rule_id,
            titlePlain: issue.title_plain,
            pageUrl: issue.page_url,
            evidence: issue.evidence,
          },
          repo: {
            list: () => platform!.github.listFiles(platform!.repo, base),
            read: (p) => platform!.github.readFile(platform!.repo, p, base),
            readBytes: (p) => platform!.github.readFileBytes(platform!.repo, p, base),
          },
          // Resizing is handed in rather than imported into the fix rules, so those stay free of
          // image libraries.
          images: { shrink: shrinkImage },
          facts: (facts ?? []).map(
            (f) =>
              ({
                key: f.key,
                value: f.value,
                confirmed: f.confirmed,
                sourceUrl: f.source_url ?? undefined,
              }) as Fact,
          ),
          pages: (pages ?? []).map((p) => {
            const sn = latest.get(p.id);
            return {
              url: p.url,
              status: p.status_code ?? 0,
              title: sn?.title ?? null,
              h1: sn?.h1?.[0] ?? null,
              description: sn?.meta_description ?? null,
              private: isPrivatePath(p.url),
            };
          }),
          llm: ctx.llm.mid.model.startsWith("mock:") ? undefined : { mid: ctx.llm.mid, fast: ctx.llm.fast },
          bannedClaims: kit?.banned_claims ?? [],
        });
      } catch (err) {
        if (err instanceof NeedsCodingAgentError) {
          // The templates cannot do this one, so try the coding agent before giving up. It only ever
          // returns text: the pull request, Judge and the approval rules below are unchanged, so a
          // change it writes is held to exactly the same standard as one a template writes.
          let why = "it could not see how to make this change in the files for this page";
          const written = await tryCodingAgent(ctx, issue, platform!, base, err.message, owner).catch(
            (codingErr: Error) => {
              why = codingErr.message;
              return null;
            },
          );
          if (!written) {
            // Said out loud either way. A model that declined and a change that was refused look
            // the same from outside, and only one of them means the problem needs a person.
            await e.status(owner, "blocked", `The coding agent did not change anything: ${why}`, {
              blockedBy: "coding_agent",
              payload: { needs_coding_agent: true, rule_id: issue.rule_id, issue_id: issue.id },
            });
            return { outcome: "needs_coding_agent" };
          }
          draft = written;
        } else throw err;
      }
      if (!draft) {
        await e.status(owner, "idle", "Nothing to change: the problem is already handled in the code");
        return { outcome: "nothing_to_change" };
      }
      if (platform.mock && input.testHook)
        draft = applyTestHook(draft, input.testHook, platform.productionUrl);
      const { data: override } = await db
        .from("rule_overrides")
        .select("tier")
        .eq("site_id", site.id)
        .eq("rule_id", issue.rule_id)
        .maybeSingle();
      const tier = effectiveTier((override?.tier as Tier | null) ?? draft.tier, site);

      // The same change, reached from two different pages, is still one change.
      //
      // A navigation bar or a footer appears on every page, so a fault in one is reported against
      // each page it was seen on. Left alone that opens an identical pull request per page: two
      // arrived for one footer image, and twenty two of these problems are outstanding. The owner
      // should be asked once.
      const fingerprint = changeHash(draft.files);
      const { data: already } = await db
        .from("fixes")
        .select("id, title_plain, pr_url")
        .eq("site_id", site.id)
        .eq("change_hash", fingerprint)
        .in("status", ["drafting", "testing", "awaiting_approval", "live"])
        .limit(1)
        .maybeSingle();
      if (already) {
        await e.status(
          owner,
          "idle",
          already.pr_url
            ? `This is the same change as "${already.title_plain}", which is already waiting for you, so it has not been raised twice.`
            : `This is the same change as "${already.title_plain}", which is already in progress.`,
          { payload: { phase: "done", fix_id: already.id } },
        );
        return { outcome: "already_proposed" };
      }

      const { data: fix, error } = await db
        .from("fixes")
        .insert({
          site_id: site.id,
          issue_id: issue.id,
          agent: draft.agent,
          tier,
          mode: "github",
          status: "drafting",
          kind: "code",
          title_plain: draft.titlePlain,
          why_plain: draft.whyPlain,
          change_hash: fingerprint,
          payload: { files: draft.files.map((f) => f.path), testHook: input.testHook ?? null },
          diff_summary: {
            files: draft.files.map((f) => ({
              path: f.path,
              additions: f.content?.split("\n").length ?? 0,
              deletions: f.content === null ? 1 : 0,
            })),
          },
        })
        .select("id")
        .single();
      if (error) throw new Error(`could not record the fix: ${error.message}`);
      await db.from("issues").update({ status: "fixing" }).eq("id", issue.id);
      const code = changeCode(draft.files);
      await e.emit(draft.agent, "change_proposed", `Proposed: ${draft.titlePlain}`, {
        payload: { fix_id: fix.id, files: draft.files.map((f) => f.path), ...(code ? { code } : {}) },
      });
      return { draft, tier, fixId: fix.id };
    })
    .addNode("apply", async (s: S): Promise<Partial<S>> => {
      const d = s.draft!;
      await e.handoff(d.agent, "Courier", "Courier is opening the pull request");
      await e.status("Courier", "working", "Opening a pull request and waiting for the preview");
      const req = {
        siteId: site.id,
        issueId: s.issue!.id,
        agent: d.agent,
        tier: s.tier,
        titlePlain: d.titlePlain,
        whyPlain: d.whyPlain,
        evidence: s.issue!.evidence,
        kind: "code" as const,
        payload: { ruleId: d.ruleId, ruleName: d.ruleName, files: d.files },
      };
      tools.setAgent("Courier");
      const preview = await tools.run(
        {
          connector: "github",
          action: "open a pull request with a preview",
          target: `${platform!.repo.owner}/${platform!.repo.repo}`,
          message: "Opened a pull request with a preview of the change, ready to test",
          failMessage: "Could not get a working preview of the change",
          // The connector already turned the build log into one plain line; show it instead of nothing.
          onError: (err) => ({
            failMessage: (err as Error).message.startsWith("The preview build failed")
              ? (err as Error).message
              : "Could not get a working preview of the change",
            detail: (err as Error).message.slice(0, 200),
          }),
        },
        () => platform!.connector.applyChange(req),
      );
      const pr = await platform!.github.getPullRequest(platform!.repo, Number(preview.draftRef));
      await db
        .from("fixes")
        .update({
          status: "testing",
          branch: pr.head,
          pr_url: pr.url,
          preview_url: preview.previewUrl ?? null,
          payload: {
            files: d.files.map((f) => f.path),
            draftRef: preview.draftRef,
            testHook: input.testHook ?? null,
          },
        })
        .eq("id", s.fixId!);
      await e.status("Courier", "idle", `PR #${pr.number} opened with a preview`, {
        lastChange: { label: `PR #${pr.number} opened`, href: pr.url },
      });
      return { draftRef: preview.draftRef, previewUrl: preview.previewUrl ?? null };
    })
    .addNode("judge", async (s: S): Promise<Partial<S>> => {
      const d = s.draft!;
      await e.handoff("Courier", "Judge", "Judge is testing the preview");
      await e.status("Judge", "working", "Testing the preview against production", { progress: 0.1 });
      const prod = platform!.productionUrl.replace(/\/$/, "");
      const preview = s.previewUrl!.replace(/\/$/, "");
      const paths = Array.from(new Set(d.files.map((f) => pathForFile(f.path))));
      const pairs = [];
      let beforeLcp: number | null = null;
      let afterLcp: number | null = null;
      tools.setAgent("Judge");
      const measure = (url: string, live: boolean) =>
        tools.run(
          {
            connector: "site",
            action: "measure speed",
            target: url,
            message: `Measured ${live ? "the live page" : "the preview"} ${url}`,
            failMessage: `Could not measure ${live ? "the live page" : "the preview"} ${url}`,
            sample: live ? "site:measure-live" : "site:measure-preview",
          },
          () => measurePage(renderer, url, signal),
          (m) => ({ detail: `the page drew in ${m.lcpMs ?? 0} ms` }),
        );
      for (const path of paths) {
        const before = await measure(prod + path, true);
        const after = await measure(preview + path, false);
        if (path === paths[0]) {
          beforeLcp = before.lcpMs;
          afterLcp = after.lcpMs;
        }
        pairs.push({ path, before: before.page, after: after.page });
      }
      const robotsChanged = d.files.some((f) => /(^|\/)robots\.txt$/.test(f.path));
      const visualIntended =
        ["Lantern", "Sprinter"].includes(d.agent) ||
        d.files.some((f) => f.path.endsWith(".html") && d.agent === "Scribe");
      const ratio = await tools
        .run(
          {
            connector: "site",
            action: "compare screenshots",
            target: preview + paths[0],
            message: "Compared pictures of the live page and the preview",
            failMessage: "Could not compare pictures of the live page and the preview",
          },
          () => visualDiff(prod + paths[0], preview + paths[0]),
          (r) => ({ detail: `${Math.round(r * 1000) / 10}% of the pixels changed` }),
        )
        .catch(() => null);
      const { data: kit } = await db
        .from("brand_kits")
        .select("banned_claims")
        .eq("site_id", site.id)
        .maybeSingle();
      const report = await judge({
        siteUrl: prod + "/",
        pairs,
        robots: robotsChanged
          ? {
              before: await fetchText(prod + "/robots.txt", signal),
              after: await fetchText(preview + "/robots.txt", signal),
            }
          : undefined,
        speed: { beforeLcpMs: beforeLcp, afterLcpMs: afterLcp },
        visualDiff: ratio === null ? undefined : { ratio, expectedVisualChange: visualIntended },
        bannedClaims: kit?.banned_claims ?? [],
        addedCopy: [d.titlePlain],
      });
      const first = pairs[0]!;
      const words = (p: typeof first.after | null) => (p ? (p.bots?.googlebot ?? p.raw).wordCount : null);
      // One line per check, so the owner sees exactly what was tested and what the numbers were.
      const shown = (v: string | number | null) => (v === null || v === "" ? "nothing" : String(v));
      for (const check of report.checks) {
        await tools.note({
          connector: "site",
          action: "check the preview",
          target: check.name,
          ok: check.passed,
          agent: "Judge",
          message: `Check passed: ${check.name}`,
          failMessage: `Check failed: ${check.name}`,
          detail: `before ${shown(check.before)}, after ${shown(check.after)}. ${check.detailPlain}`,
        });
      }
      await db
        .from("fixes")
        .update({
          judge_report: report,
          before_metrics: { botWords: words(first.before), lcpMs: beforeLcp, paths },
          after_metrics: { botWords: words(first.after), lcpMs: afterLcp, visualDiff: ratio },
          status: report.passed ? "testing" : "failed",
        })
        .eq("id", s.fixId!);
      await platform!.connector.reportJudge(s.draftRef!, {
        after_words: words(first.after) ?? undefined,
        visual_diff_link: ratio === null ? undefined : `${Math.round(ratio * 1000) / 10}% of pixels changed`,
      });
      if (!report.passed) {
        // Explained and then closed. A rejected change left open sits in the owner's list looking
        // exactly like one that passed, and the whole point of judging it was to keep it away from
        // their site.
        await withdrawRejectedChange(
          platform!.github,
          platform!.repo,
          Number(s.draftRef),
          report.summaryPlain,
        );
        await db.from("issues").update({ status: "open" }).eq("id", s.issue!.id);
        await e.emit("Judge", "error", `${report.summaryPlain} The change has been withdrawn.`, {
          state: "idle",
          payload: { fix_id: s.fixId, checks: report.checks.filter((c) => !c.passed) },
        });
        return { report, outcome: "judge_failed" };
      }
      await e.status("Judge", "idle", `Passed ${report.checks.length} checks on the preview`, {
        payload: { phase: "done", fix_id: s.fixId },
      });
      return { report };
    })
    .addNode("gate", async (s: S): Promise<Partial<S>> => {
      if (needsApproval(s.tier, site)) {
        await db.from("fixes").update({ status: "awaiting_approval" }).eq("id", s.fixId!);
        const { data: owners } = await db
          .from("org_members")
          .select("user_id")
          .eq("org_id", site.orgId)
          .in("role", ["owner", "admin", "approver"]);
        await db.from("approvals").insert({
          site_id: site.id,
          fix_id: s.fixId,
          channel: "dashboard",
          requested_to: (owners ?? []).map((o) => o.user_id),
        });
        await notifyApprovers(ctx, s.fixId!, s.draft!.titlePlain, TIER_LABEL[s.tier]);
        await db.from("issues").update({ status: "awaiting_approval" }).eq("id", s.issue!.id);
        await e.emit("Judge", "waiting_approval", `Waiting for your approval: ${s.draft!.titlePlain}`, {
          state: "waiting_approval",
          payload: { fix_id: s.fixId },
        });
        return { outcome: "awaiting_approval" };
      }
      await db.from("fixes").update({ status: "approved" }).eq("id", s.fixId!);
      await db.rpc("request_job", {
        _site: site.id,
        _job_type: "publish",
        _input: { fix_id: s.fixId },
        _idempotency_key: `publish-${s.fixId}`,
      });
      await e.handoff("Judge", "Courier", "Green fix approved automatically, Courier will publish it");
      return { outcome: "auto_approved" };
    })
    .addEdge(START, "pick")
    .addConditionalEdges("pick", (s: S) => (s.issue ? "write_fix" : END))
    .addConditionalEdges("write_fix", (s: S) => (s.fixId ? "apply" : END))
    .addEdge("apply", "judge")
    .addConditionalEdges("judge", (s: S) => (s.report?.passed ? "gate" : END))
    .addEdge("gate", END)
    .compile();

  // A fix row and its issue must never be left mid flight: a crash here would otherwise leave the change
  // stuck on "drafting" and the problem stuck on "being fixed", where nothing picks either of them up again.

  try {
    return await withToolLog(tools, async () => {
      const out = await graph.invoke(
        {
          issue: null,
          draft: null,
          fixId: null,
          draftRef: null,
          previewUrl: null,
          report: null,
          outcome: "",
        },
        { signal },
      );
      return { outcome: out.outcome, fix_id: out.fixId, issue_id: out.issue?.id ?? null };
    });
  } catch (err) {
    const { data: stuck } = await db
      .from("fixes")
      .select("id, issue_id")
      .eq("site_id", site.id)
      .in("status", ["drafting", "testing"])
      .order("created_at", { ascending: false })
      .limit(1);
    const row = stuck?.[0];
    if (row) {
      await db.from("fixes").update({ status: "failed" }).eq("id", row.id);
      if (row.issue_id) await db.from("issues").update({ status: "open" }).eq("id", row.issue_id);
    }
    throw err;
  } finally {
    await renderer.close();
  }
}

/** Mock platform only: deliberately bad or slow changes for the P3 acceptance scenario. */
function applyTestHook(
  d: FixDraft,
  hook: "bad_change" | "slow_after_release",
  productionUrl: string,
): FixDraft {
  const port = new URL(productionUrl).port;
  const files = d.files.map((f) => {
    if (!f.content || !f.path.endsWith(".html")) return f;
    if (hook === "bad_change")
      return {
        ...f,
        content: f.content.replace(/<head>/i, '<head>\n<meta name="robots" content="noindex">'),
      };
    const slow = `<script>if (location.port === "${port}") { const t = Date.now(); while (Date.now() - t < 3000) {} }</script>`;
    return { ...f, content: f.content.replace(/<\/head>/i, `${slow}\n</head>`) };
  });
  return { ...d, files };
}
