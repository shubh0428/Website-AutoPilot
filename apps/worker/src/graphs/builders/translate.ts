// Polyglot translation sync (C15). A language version goes stale when the source page's visible text (from
// the latest snapshot) no longer matches the hash it was translated from. With an AI key, Polyglot translates
// the source again (glossary terms such as the brand name are never translated) and updates the target file
// through the normal change path. Without a key it marks the version stale and says it is blocked; it never
// invents a translation.
import { createHash } from "node:crypto";
import type { Fact } from "@autopilot/core";
import { fileForPath, projectKind, publicDir, type FixDraft } from "@autopilot/agents";
import {
  applyTranslation,
  detectLanguageVersions,
  glossaryFrom,
  keepsGlossary,
  mainInner,
  originOf,
  parseTranslation,
  pathOf,
  translationRequest,
} from "@autopilot/agents/build/index";
import { RULE_META_BY_ID, visibleText } from "@autopilot/rules";
import type { JobContext } from "../../runtime/context";
import { untrusted } from "../../runtime/llm";
import { Renderer } from "../../sense/lens";
import { NotConnectedError, platformFor, type SitePlatform } from "../../ship/platform";
import { proposeCodeChange } from "./change-path";

/** Translations rewritten per run, so one run never opens a flood of pull requests. */
const MAX_PER_RUN = 3;

interface TranslationRow {
  id: string;
  source_url: string;
  lang: string;
  target_url: string;
  source_hash: string | null;
  synced_at: string | null;
  status: "in_sync" | "stale" | "syncing";
}

export const textHash = (html: string) =>
  createHash("sha256").update(visibleText(html).replace(/\s+/g, " ").trim()).digest("hex");

/** Hash of the visible text of a page's latest snapshot, with the time it was taken. */
async function latestHash(ctx: JobContext, url: string): Promise<{ hash: string; at: string } | null> {
  const { db, site, storage } = ctx;
  const { data: page } = await db
    .from("pages")
    .select("id")
    .eq("site_id", site!.id)
    .eq("url", url)
    .maybeSingle();
  if (!page) return null;
  const { data: snap } = await db
    .from("page_snapshots")
    .select("raw_html_path, rendered_html_path, created_at")
    .eq("site_id", site!.id)
    .eq("page_id", page.id)
    .eq("ua", "human")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const path = snap?.rendered_html_path ?? snap?.raw_html_path;
  if (!snap || !path) return null;
  const bytes = await storage.get("snapshots", path);
  if (!bytes) return null;
  return { hash: textHash(new TextDecoder().decode(bytes)), at: snap.created_at as string };
}

export async function translateJob(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("translate needs a site");
  await e.status("Polyglot", "thinking", "Checking your language versions for changes");

  let platform: SitePlatform | null = null;
  try {
    platform = await platformFor(db, site.id);
  } catch (err) {
    if (!(err instanceof NotConnectedError)) throw err;
  }
  const origin = originOf(site.url);
  let repo: { files: string[]; read(p: string): Promise<string | null> } | null = null;
  if (platform) {
    const p = platform;
    const base = await p.github.defaultBranch(p.repo);
    const files = await p.github.listFiles(p.repo, base);
    if (projectKind(files) === "static") {
      repo = { files, read: (path) => p.github.readFile(p.repo, path, base) };
      // Register language versions found in the repo, so later source changes are noticed.
      const pub = publicDir("static", files);
      const index = (await repo.read(`${pub}index.html`)) ?? "";
      const defaultLang = (
        index.match(/<html[^>]*\blang=["']([^"']+)["']/i)?.[1] ??
        site.language ??
        "en"
      ).toLowerCase();
      const { groups } = detectLanguageVersions(files, pub, defaultLang);
      const fresh = [];
      for (const group of groups.values()) {
        const source = group.find((g) => g.lang === defaultLang);
        if (!source || group.length < 2) continue;
        const baseline = await latestHash(ctx, origin + source.path);
        for (const t of group.filter((g) => g !== source))
          fresh.push({
            site_id: site.id,
            source_url: origin + source.path,
            lang: t.lang,
            target_url: origin + t.path,
            source_hash: baseline?.hash ?? null,
            synced_at: new Date().toISOString(),
            status: "in_sync",
          });
      }
      if (fresh.length)
        await db
          .from("translations")
          .upsert(fresh, { onConflict: "site_id,source_url,lang", ignoreDuplicates: true });
    }
  }

  const { data } = await db
    .from("translations")
    .select("id, source_url, lang, target_url, source_hash, synced_at, status")
    .eq("site_id", site.id);
  const rows = (data ?? []) as TranslationRow[];
  const hashes = new Map<string, { hash: string; at: string } | null>();
  let newlyStale = 0;
  for (const r of rows) {
    if (!hashes.has(r.source_url)) hashes.set(r.source_url, await latestHash(ctx, r.source_url));
    const now = hashes.get(r.source_url);
    if (!now) continue;
    if (r.status === "syncing") {
      await settleSyncing(ctx, r, now.hash);
      continue;
    }
    if (r.source_hash === null) {
      await db.from("translations").update({ source_hash: now.hash }).eq("id", r.id);
      continue;
    }
    const changedSince = !r.synced_at || Date.parse(now.at) > Date.parse(r.synced_at);
    if (r.status === "in_sync" && changedSince && now.hash !== r.source_hash) {
      await db.from("translations").update({ status: "stale" }).eq("id", r.id);
      r.status = "stale";
      newlyStale++;
    }
  }
  const stale = rows.filter((r) => r.status === "stale");
  if (newlyStale)
    await e.emit(
      "Polyglot",
      "finding",
      `${newlyStale} language version${newlyStale > 1 ? "s are" : " is"} out of date with the source page`,
      { payload: { stale: stale.map((s) => s.target_url) } },
    );
  if (!stale.length) {
    await e.status(
      "Polyglot",
      "idle",
      rows.length ? "Every language version matches its source page" : "No language versions to keep in sync",
      { payload: { phase: "done" } },
    );
    return { stale: 0, tracked: rows.length };
  }
  if (ctx.llm.mid.model.startsWith("mock:")) {
    await e.status("Polyglot", "blocked", "Polyglot needs an AI key to translate", {
      blockedBy: "anthropic",
      payload: { stale: stale.map((s) => s.target_url) },
    });
    return { stale: stale.length, blocked: "anthropic" };
  }
  if (!platform || !repo) {
    await e.status(
      "Polyglot",
      "blocked",
      platform
        ? "Translation sync for this kind of site needs the coding agent"
        : "Connect GitHub so Polyglot can update the language versions",
      { blockedBy: platform ? "anthropic" : "github" },
    );
    return { stale: stale.length, blocked: platform ? "coding_agent" : "github" };
  }
  return syncStale(ctx, platform, repo, stale.slice(0, MAX_PER_RUN), hashes);
}

/** A sync waits on its pull request: live means in sync, a failed or undone change means stale again. */
async function settleSyncing(ctx: JobContext, r: TranslationRow, hash: string) {
  const { data: fix } = await ctx.db
    .from("fixes")
    .select("status, live_at, payload")
    .eq("site_id", ctx.site!.id)
    .eq("agent", "Polyglot")
    .contains("payload", { translation_id: r.id })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!fix) return;
  const recorded: unknown = fix.payload?.source_hash;
  const sourceHash = typeof recorded === "string" ? recorded : hash;
  if (fix.status === "live")
    await ctx.db
      .from("translations")
      .update({
        status: "in_sync",
        source_hash: sourceHash,
        synced_at: fix.live_at ?? new Date().toISOString(),
      })
      .eq("id", r.id);
  else if (fix.status === "failed" || fix.status === "rolled_back")
    await ctx.db.from("translations").update({ status: "stale" }).eq("id", r.id);
}

async function syncStale(
  ctx: JobContext,
  platform: SitePlatform,
  repo: { files: string[]; read(p: string): Promise<string | null> },
  stale: TranslationRow[],
  hashes: Map<string, { hash: string; at: string } | null>,
): Promise<Record<string, unknown>> {
  const { db, site } = ctx;
  const e = ctx.emitter!; // checked by translateJob
  const { data: factRows } = await db
    .from("facts")
    .select("key, value, confirmed")
    .eq("site_id", site!.id)
    .eq("confirmed", true);
  const glossary = glossaryFrom((factRows ?? []) as Fact[]);
  const renderer = new Renderer();
  const done: { target: string; fix_id?: string; outcome: string }[] = [];
  try {
    for (const r of stale) {
      const sourceFile = fileForPath("static", repo.files, pathOf(r.source_url));
      const targetFile = fileForPath("static", repo.files, pathOf(r.target_url));
      if (!sourceFile || !targetFile) {
        done.push({ target: r.target_url, outcome: "file_not_found" });
        continue;
      }
      const [source, target] = await Promise.all([repo.read(sourceFile), repo.read(targetFile)]);
      if (!source || !target) continue;
      await e.status("Polyglot", "working", `Translating ${pathOf(r.source_url)} into ${r.lang}`, {
        progress: 0.3,
      });
      const req = translationRequest(
        {
          lang: r.lang,
          glossary,
          title: source.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.trim() ?? "",
          description:
            source.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i)?.[1] ?? "",
          mainHtml: mainInner(source),
        },
        untrusted,
      );
      const res = await ctx.llm.mid.complete(
        { system: req.system, prompt: req.prompt, maxTokens: 4000 },
        ctx.signal,
      );
      const t = parseTranslation(res.text);
      const lost = t ? keepsGlossary(source, `${t.title} ${t.description} ${t.mainHtml}`, glossary) : [];
      if (!t || lost.length) {
        await e.emit(
          "Polyglot",
          "error",
          t
            ? `The translation changed protected names (${lost.join(", ")}), so it was not used`
            : "The translation came back in the wrong shape, so it was not used",
          { payload: { target: r.target_url } },
        );
        done.push({ target: r.target_url, outcome: "rejected" });
        continue;
      }
      const draft: FixDraft = {
        agent: "Polyglot",
        ruleId: "R010",
        ruleName: RULE_META_BY_ID.R010?.name ?? "R010",
        tier: "amber",
        titlePlain: `Update the ${r.lang} version of ${pathOf(r.source_url) === "/" ? "the home page" : pathOf(r.source_url)}`,
        whyPlain: `The source page changed after it was translated, so ${r.lang} visitors saw old text. Polyglot translated the new version and kept protected names (${glossary.join(", ") || "none"}) as they are. A person should check key pages before approving.`,
        files: [{ path: targetFile, content: applyTranslation(target, t, r.lang) }],
      };
      await db.from("translations").update({ status: "syncing" }).eq("id", r.id);
      const out = await proposeCodeChange(ctx, platform, renderer, {
        draft,
        issueId: null,
        evidence: { urls: [r.source_url, r.target_url], verified: true },
        expectVisualChange: true,
        payload: { translation_id: r.id, source_hash: hashes.get(r.source_url)?.hash ?? null },
      });
      if (out.outcome === "judge_failed")
        await db.from("translations").update({ status: "stale" }).eq("id", r.id);
      done.push({ target: r.target_url, fix_id: out.fixId, outcome: out.outcome });
    }
  } finally {
    await renderer.close();
  }
  await e.status(
    "Polyglot",
    "idle",
    `${done.filter((d) => d.fix_id).length} translation update${done.length === 1 ? "" : "s"} proposed`,
    { payload: { phase: "done" } },
  );
  return { stale: stale.length, synced: done };
}
