// Ledger (spec sections 6, 11 and 14; R019, R020, T04). Without input: read the latest human snapshots,
// suggest unconfirmed facts for keys the registry does not have yet, and record conflicts between pages and
// confirmed facts. With {fact_key, trigger: "T04"}: a confirmed fact changed, so every page and llms.txt
// still showing the old value is updated through the normal change path, and Herald is told to update
// the profiles.
import type { Fact } from "@autopilot/core";
import { fileForPath, projectKind, publicDir } from "@autopilot/agents";
import {
  CONFIRMED_WHERE,
  bestValues,
  containsValue,
  extractFacts,
  factString,
  factTier,
  findConflicts,
  parseLlmFacts,
  replaceFactValue,
  shouldPropose,
  type FactObservation,
} from "@autopilot/agents/grow/index";
import { RULE_META_BY_ID, isPrivatePath, visibleText } from "@autopilot/rules";
import type { JobContext } from "../../runtime/context";
import { MockLLM, untrusted } from "../../runtime/llm";
import { NotConnectedError, platformFor } from "../../ship/platform";
import { shipCodeChange } from "./change";
import { loadVoiceHistory } from "./voice";

const MAX_PAGES = 200;
const MAX_LLM_PAGES = 20;

interface PageText {
  pageId: string;
  url: string;
  path: string;
  html: string;
  text: string;
}

/** Latest human snapshot of every public page, with its stored HTML. */
export async function latestPageTexts(ctx: JobContext): Promise<PageText[]> {
  const { db, site, storage } = ctx;
  if (!site) return [];
  const { data: pages } = await db.from("pages").select("id, url, path").eq("site_id", site.id).limit(2000);
  const byId = new Map((pages ?? []).map((p) => [p.id as string, p]));
  const { data: snaps } = await db
    .from("page_snapshots")
    .select("page_id, raw_html_path, rendered_html_path, created_at")
    .eq("site_id", site.id)
    .eq("ua", "human")
    .order("created_at", { ascending: false })
    .limit(4000);
  const seen = new Set<string>();
  const out: PageText[] = [];
  for (const s of snaps ?? []) {
    if (seen.has(s.page_id) || out.length >= MAX_PAGES) continue;
    seen.add(s.page_id);
    const page = byId.get(s.page_id);
    const path = (s.rendered_html_path ?? s.raw_html_path) as string | null;
    if (!page || !path || isPrivatePath(page.url)) continue;
    const bytes = await storage.get("snapshots", path);
    if (!bytes) continue;
    const html = new TextDecoder().decode(bytes);
    out.push({
      pageId: page.id,
      url: page.url,
      path: page.path ?? new URL(page.url).pathname,
      html,
      text: visibleText(html),
    });
  }
  return out;
}

const realLlm = (ctx: JobContext) =>
  !(ctx.llm.fast instanceof MockLLM) && !ctx.llm.fast.model.startsWith("mock:");

const LLM_SYSTEM =
  "You read one page of a business website and list the business facts it states. Reply with only a JSON array of " +
  'objects {"key", "value", "quote"}. Use snake_case keys such as phone, email, office_address, founded, team_size, ' +
  "projects_count, clients_count, years_experience, opening_hours, price_from, licence. Only facts the page states in " +
  "its own words; never guess or complete missing details. Reply [] when there are none.";

export async function ledgerJob(ctx: JobContext): Promise<Record<string, unknown>> {
  const input = ctx.msg.input as { fact_key?: string; trigger?: string };
  if (input.fact_key) return syncFact(ctx, input.fact_key);
  return extractFactsAndConflicts(ctx);
}

async function extractFactsAndConflicts(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("ledger needs a site");
  await e.status("Ledger", "working", "Reading the facts your pages state", { progress: 0.1 });
  const pages = await latestPageTexts(ctx);
  if (!pages.length) {
    await e.status("Ledger", "idle", "No stored pages to read yet: run a full scan first");
    return { pages: 0, suggested: 0, conflicts: 0 };
  }
  const observations: FactObservation[] = [];
  let llmPages = 0;
  for (const p of pages) {
    for (const c of extractFacts(p.text)) observations.push({ key: c.key, value: c.value, where: p.url });
    if (realLlm(ctx) && llmPages < MAX_LLM_PAGES && ctx.budget.spentUsd() < ctx.budget.maxUsd) {
      llmPages++;
      const res = await ctx.llm.fast.complete(
        { system: LLM_SYSTEM, prompt: untrusted(p.url, p.text, 8000), maxTokens: 800 },
        ctx.signal,
      );
      for (const c of parseLlmFacts(res.text)) {
        // Keep only what the page really says: the value must appear in the text.
        if (containsValue(p.text, c.key, c.value))
          observations.push({ key: c.key, value: c.value, where: p.url });
      }
    }
  }

  const { data: facts } = await db.from("facts").select("key, value, confirmed").eq("site_id", site.id);
  const existing = new Set((facts ?? []).map((f) => f.key as string));
  const suggestions = [...bestValues(observations)].filter(([key]) => !existing.has(key));
  if (suggestions.length) {
    const { error } = await db.from("facts").upsert(
      suggestions.map(([key, v]) => ({
        site_id: site.id,
        key,
        value: v.value,
        source_url: v.where,
        confirmed: false,
      })),
      { onConflict: "site_id,key", ignoreDuplicates: true },
    );
    if (error) throw new Error(`could not save suggested facts: ${error.message}`);
    await e.emit("Ledger", "finding", `${suggestions.length} facts found on your pages to confirm`, {
      payload: { keys: suggestions.map(([k]) => k) },
    });
  }

  const confirmed = (facts ?? [])
    .filter((f) => f.confirmed)
    .map((f) => ({ key: f.key as string, value: f.value }));
  const conflicts = findConflicts(observations, confirmed);
  // Every conflict ever raised for this site, not just the open ones. An owner who picks a value marks
  // the conflict resolved; looking only at open ones used to insert a fresh copy on the next run, so the
  // same question came back however often it was answered. A settled key is not asked again: the pages
  // that still disagree are brought into line by the confirmed fact path below instead.
  const { data: known } = await db.from("fact_conflicts").select("id, key, status").eq("site_id", site.id);
  const openByKey = new Map(
    (known ?? []).filter((c) => c.status === "open").map((c) => [c.key as string, c.id as string]),
  );
  const settledKeys = new Set((known ?? []).filter((c) => c.status !== "open").map((c) => c.key as string));
  let created = 0;
  for (const c of conflicts) {
    const id = openByKey.get(c.key);
    if (id) {
      await db.from("fact_conflicts").update({ values: c.values }).eq("id", id);
      continue;
    }
    if (settledKeys.has(c.key)) continue; // answered once already; the same question is not asked again
    const { error } = await db
      .from("fact_conflicts")
      .insert({ site_id: site.id, key: c.key, values: c.values });
    if (error) throw new Error(`could not save a fact conflict: ${error.message}`);
    created++;
    const shown = c.values
      .map((v) => `${v.value}${v.where_found.includes(CONFIRMED_WHERE) ? " (confirmed)" : ""}`)
      .join(" and ");
    await e.emit("Ledger", "finding", `Your pages disagree about ${c.key.replace(/_/g, " ")}: ${shown}`, {
      foundDelta: 1,
      payload: { key: c.key, values: c.values },
    });
  }
  await e.status(
    "Ledger",
    "idle",
    conflicts.length
      ? `${conflicts.length} facts disagree across your pages`
      : `Read ${pages.length} pages: no facts disagree`,
    { payload: { phase: "done", suggested: suggestions.length, conflicts: conflicts.length } },
  );
  return {
    pages: pages.length,
    llm_pages: llmPages,
    suggested: suggestions.length,
    conflicts: conflicts.length,
    new_conflicts: created,
  };
}

const label = (key: string) => key.replace(/_/g, " ");

async function syncFact(ctx: JobContext, key: string): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("ledger needs a site");
  const { data: fact } = await db
    .from("facts")
    .select("key, value, confirmed")
    .eq("site_id", site.id)
    .eq("key", key)
    .maybeSingle();
  const { data: event } = await db
    .from("events")
    .select("id, payload")
    .eq("site_id", site.id)
    .eq("source", "fact_registry")
    .eq("type", "fact_changed")
    .eq("payload->>key", key)
    .eq("processed", false)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const done = async () => {
    if (event) await db.from("events").update({ processed: true }).eq("id", event.id);
  };
  const payload: unknown = event?.payload;
  const oldValue =
    payload && typeof payload === "object" && "old_value" in payload ? payload.old_value : undefined;
  if (
    !fact?.confirmed ||
    oldValue === null ||
    oldValue === undefined ||
    factString(oldValue) === factString(fact.value)
  ) {
    await done();
    await e.status(
      "Ledger",
      "idle",
      `Nothing to update for ${label(key)}: there is no earlier value on your pages`,
    );
    return { outcome: "nothing_to_sync", key };
  }
  await e.status(
    "Ledger",
    "working",
    `Your ${label(key)} changed: finding every page that still shows the old one`,
    { progress: 0.1 },
  );

  // Herald updates the off site profiles (Business Profile, portals); an award also becomes a profile post.
  const profileEvent = {
    site_id: site.id,
    source: "fact_registry",
    payload: { key, old_value: oldValue, value: fact.value },
  };
  await db.from("events").insert({ ...profileEvent, type: "profile_update_needed" });
  if (/award/i.test(key))
    await db.from("events").insert({
      ...profileEvent,
      type: "award",
      payload: { ...profileEvent.payload, title: factString(fact.value) },
    });
  await e.handoff("Ledger", "Herald", `Herald will update your profiles with the new ${label(key)}`);

  const pages = (await latestPageTexts(ctx)).filter(
    (p) => containsValue(p.text, key, oldValue) || containsValue(p.html, key, oldValue),
  );
  if (!shouldPropose("Ledger", "code", await loadVoiceHistory(db, site.id))) {
    await done();
    await e.status(
      "Ledger",
      "idle",
      `You turned down recent fact updates, so ${pages.length} pages with the old ${label(key)} are listed for you instead`,
      { payload: { urls: pages.map((p) => p.url) } },
    );
    return { outcome: "skipped_by_voice_memory", key, pages: pages.map((p) => p.url) };
  }

  let platform;
  try {
    platform = await platformFor(db, site.id);
  } catch (err) {
    if (err instanceof NotConnectedError) {
      await done();
      await e.status(
        "Ledger",
        "blocked",
        `${pages.length} pages still show the old ${label(key)}. ${err.message}`,
        { blockedBy: err.connection, payload: { urls: pages.map((p) => p.url) } },
      );
      return { outcome: "blocked", missing: err.connection, pages: pages.map((p) => p.url) };
    }
    throw err;
  }
  const base = await platform.github.defaultBranch(platform.repo);
  const files = await platform.github.listFiles(platform.repo, base);
  const kind = projectKind(files);
  const targets = new Set<string>();
  for (const p of pages) {
    const file = fileForPath(kind, files, p.path);
    if (file) targets.add(file);
  }
  const llms = `${publicDir(kind, files)}llms.txt`;
  if (files.includes(llms)) targets.add(llms);
  const changed: { path: string; content: string }[] = [];
  for (const path of targets) {
    const content = await platform.github.readFile(platform.repo, path, base);
    const next = content === null ? null : replaceFactValue(content, key, oldValue, fact.value);
    if (next !== null) changed.push({ path, content: next });
  }
  await done();
  if (!changed.length) {
    await e.status(
      "Ledger",
      "idle",
      pages.length
        ? `${pages.length} pages show the old ${label(key)}, but it is not in the site's source files`
        : `No page shows the old ${label(key)}`,
      {
        payload: { urls: pages.map((p) => p.url) },
      },
    );
    return {
      outcome: pages.length ? "not_in_source" : "nothing_to_change",
      key,
      pages: pages.map((p) => p.url),
    };
  }

  const ruleId = /phone|address|name|email/i.test(key) ? "R020" : "R019";
  const issueEvidence = {
    urls: pages.map((p) => p.url).slice(0, 20),
    snippets: [
      { label: "Old value", text: factString(oldValue) },
      { label: "New confirmed value", text: factString(fact.value) },
    ],
    numbers: { pages: pages.length },
    verified: true,
  };
  const { data: issue } = await db
    .from("issues")
    .upsert(
      {
        site_id: site.id,
        rule_id: ruleId,
        fingerprint: `${ruleId}-T04-${key}-${event?.id ?? "manual"}`,
        severity: "medium",
        title_plain: `${pages.length || changed.length} places still show your old ${label(key)}`,
        evidence: issueEvidence,
        verified: true,
        status: "open",
        owner_agent: "Ledger",
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "site_id,fingerprint" },
    )
    .select("id")
    .single();

  const { data: all } = await db
    .from("facts")
    .select("key, value, confirmed, source_url")
    .eq("site_id", site.id)
    .eq("confirmed", true);
  const where = changed.map((c) => c.path).join(", ");
  const result = await shipCodeChange(ctx, platform, {
    agent: "Ledger",
    issueId: issue?.id ?? null,
    ruleId,
    ruleName: RULE_META_BY_ID[ruleId]?.name ?? "Facts contradict across pages",
    tier: factTier(key),
    titlePlain: `Update your ${label(key)} to ${factString(fact.value)}`,
    whyPlain: `You changed your ${label(key)} from ${factString(oldValue)} to ${factString(fact.value)}. These files still showed the old one: ${where}.`,
    evidence: issueEvidence,
    files: changed,
    addedCopy: [factString(fact.value)],
    facts: (all ?? []).map(
      (f) => ({ key: f.key, value: f.value, confirmed: true, sourceUrl: f.source_url ?? undefined }) as Fact,
    ),
  });
  await e.status(
    "Ledger",
    "idle",
    `Updated ${label(key)} in ${changed.length} files: ${result.outcome === "awaiting_approval" ? "waiting for your approval" : result.outcome.replace(/_/g, " ")}`,
    {
      payload: { phase: "done", fix_id: result.fixId },
    },
  );
  return {
    outcome: result.outcome,
    key,
    fix_id: result.fixId,
    files: changed.map((c) => c.path),
    pages: pages.map((p) => p.url),
  };
}
