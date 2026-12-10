// oracle_panel graph (spec sections 13, 22, trigger T09): Oracle asks every prompt of the panel to every
// connected assistant several times, Rival maps the cited sources, Strategist turns every missed answer
// into a ticket with a reason, and the AI scores are saved. Sample answers (no keys) are never ticketed or scored.
import type { Fact } from "@autopilot/core";
import { priceOf } from "../runtime/llm";
import { aiShareOfVoice, citationShare } from "@autopilot/core";
import { analyseAnswer, buildPanel, missReason, type BrandProfile } from "@autopilot/agents";
import { MockAssistant, assistantsFrom, type Assistant, type Fetch } from "@autopilot/connectors";
import { flag } from "../env";
import type { JobContext } from "../runtime/context";
import { mapLimit } from "./scan-common";

let fetchImpl: Fetch = fetch;
/** Test seam: route assistant API calls through a fake HTTP layer. */
export function setOracleFetch(f: Fetch) {
  fetchImpl = f;
}

const PORTAL =
  /(houzz|yelp|trustpilot|tripadvisor|clutch|propertyfinder|bayut|google\.com|maps\.|directory|reviews?)/i;
const NEWS = /(news|times|post|journal|herald|gazette|magazine|guardian|reuters|bbc)/i;
const FORUM = /(reddit|quora|forum|stackexchange)/i;

export function sourceKind(domain: string, clientDomain: string, competitorDomains: string[]): string {
  if (domain === clientDomain || domain.endsWith(`.${clientDomain}`)) return "own";
  if (competitorDomains.some((c) => domain === c || domain.endsWith(`.${c}`))) return "competitor";
  if (FORUM.test(domain)) return "forum";
  if (NEWS.test(domain)) return "news";
  if (/(trustpilot|yelp|reviews?)/i.test(domain)) return "review";
  if (PORTAL.test(domain)) return "directory";
  return "other";
}

/** Which connection row holds the key for which assistant. */
const ASSISTANT_CONNECTIONS: Record<string, string> = {
  ai_openai: "OPENAI_API_KEY",
  ai_anthropic: "ANTHROPIC_API_KEY",
  ai_gemini: "GEMINI_API_KEY",
  ai_perplexity: "PERPLEXITY_API_KEY",
};

/**
 * The assistant keys this site has given us, read from the vault.
 *
 * Read fresh on every run rather than held, so a key the owner removes stops being used straight
 * away instead of carrying on until the worker restarts.
 */
async function siteAssistantKeys(
  db: JobContext["db"],
  siteId: string,
): Promise<Record<string, string>> {
  const { data: rows } = await db
    .from("connections")
    .select("type, vault_secret_id, meta")
    .eq("site_id", siteId)
    .in("type", [...Object.keys(ASSISTANT_CONNECTIONS), "serp"]);
  const out: Record<string, string> = {};
  for (const row of rows ?? []) {
    if (!row.vault_secret_id) continue;
    const { data: secret } = await db.rpc("read_secret", { _id: row.vault_secret_id });
    if (typeof secret !== "string" || secret.length < 8) continue;
    if (row.type === "serp") {
      // One row holds both halves, because a login without its password is no use on its own.
      const login = (row.meta as { login?: string } | null)?.login;
      if (login) {
        out.SERP_API_LOGIN = login;
        out.SERP_API_PASSWORD = secret;
      }
      continue;
    }
    const name = ASSISTANT_CONNECTIONS[row.type];
    if (name) out[name] = secret;
  }
  return out;
}

export async function oracleGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  if (!site || !e) throw new Error("oracle needs a site");
  const runs = Math.max(1, Number(process.env.ORACLE_RUNS ?? 3));

  const [{ data: factRows }, { data: comps }] = await Promise.all([
    db.from("facts").select("key, value, confirmed").eq("site_id", site.id),
    db.from("competitors").select("name, domain").eq("site_id", site.id),
  ]);
  const facts: Fact[] = (factRows ?? []).map((f) => ({ key: f.key, value: f.value, confirmed: f.confirmed }));
  const fact = (k: string) => facts.find((f) => f.key === k)?.value as string | undefined;
  const brand = fact("brand_name") ?? site.name;
  const profile: BrandProfile = {
    brand,
    alternateNames: ((fact("alternate_names") as unknown as string[] | undefined) ?? []).filter(Boolean),
    domain: site.domain.replace(/^www\./, ""),
    competitors: (comps ?? []).map((c) => ({ name: c.name, domain: c.domain })),
  };

  // Assistants: this site's own keys first, then any shared ones, then the mock only when asked for
  // (ORACLE_MOCK=1).
  //
  // A client's own key matters beyond tidiness: it is their bill, their rate limit and their account
  // to revoke, and a shared key means none of those are theirs.
  let assistants: Assistant[] = assistantsFrom({ ...process.env, ...(await siteAssistantKeys(db, site.id)) }, fetchImpl);
  if (!assistants.length && flag("ORACLE_MOCK")) {
    const sample = { brand, competitors: profile.competitors.map((c) => c.name), brandUrl: site.url };
    assistants = (["openai", "anthropic", "perplexity"] as const).map((k) => new MockAssistant(k, sample));
  }
  if (!assistants.length) {
    await e.status("Oracle", "blocked", "Connect an AI assistant key so Oracle can ask the buyer questions", {
      blockedBy: "ai_keys",
    });
    return { blocked: true };
  }

  // Panel: existing, or built from the niche template, the client's data and Search Console queries.
  let { data: panel } = await db
    .from("prompt_panels")
    .select("id, name")
    .eq("site_id", site.id)
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (!panel) {
    const { data: q } = await db
      .from("gsc_daily")
      .select("query, impressions")
      .eq("site_id", site.id)
      .order("impressions", { ascending: false })
      .limit(200);
    const prompts = buildPanel(
      site.niche ?? "interior_design",
      { brand, city: fact("city"), competitors: profile.competitors.map((c) => c.name) },
      [...new Set((q ?? []).map((r) => r.query))],
    );
    const { data: created } = await db
      .from("prompt_panels")
      .insert({
        site_id: site.id,
        name: `${brand} buyer questions`,
        language: site.language,
        niche: site.niche,
      })
      .select("id, name")
      .single();
    panel = created!;
    await db.from("prompts").insert(
      prompts.map((p) => ({
        site_id: site.id,
        panel_id: panel!.id,
        text: p.text,
        intent: p.intent,
        is_brand: p.isBrand,
      })),
    );
  }
  const { data: prompts } = await db
    .from("prompts")
    .select("id, text, intent, is_brand")
    .eq("panel_id", panel.id);
  const total = (prompts ?? []).length * assistants.length * runs;
  await e.status(
    "Oracle",
    "working",
    `Asking ${assistants.length} assistant${assistants.length === 1 ? "" : "s"} ${prompts?.length ?? 0} questions, ${runs} times each`,
    { progress: 0 },
  );

  type Row = {
    prompt_id: string;
    assistant: string;
    run_no: number;
    answer_text: string;
    mentioned: boolean;
    position: number | null;
    competitors: string[];
    cited_urls: string[];
    accuracy_flags: unknown;
    sentiment: string;
    is_mock: boolean;
  };
  const jobs = (prompts ?? []).flatMap((p) =>
    assistants.flatMap((a) => Array.from({ length: runs }, (_, i) => ({ p, a, run: i + 1 }))),
  );
  let done = 0;
  const rows = (
    await mapLimit(jobs, 3, async ({ p, a, run }): Promise<Row | null> => {
      try {
        const ans = await a.ask(p.text, { signal });
        // Asking an assistant is a model call like any other. Left uncounted, the whole job reports
        // nothing spent, and a job that spends real money while reporting zero is worse than one
        // that reports a number nobody likes.
        if (ans.usage)
          ctx.meter.add({
            text: ans.text,
            model: ans.model,
            tokensIn: ans.usage.tokensIn,
            tokensOut: ans.usage.tokensOut,
            costUsd: priceOf(ans.model, ans.usage.tokensIn, ans.usage.tokensOut),
          });
        const an = analyseAnswer(ans, profile, facts);
        done++;
        if (done % 5 === 0)
          await e.emit("Oracle", "thought_summary", `Asked ${done} of ${total}`, {
            progress: done / total,
            state: "working",
          });
        return {
          prompt_id: p.id,
          assistant: a.key,
          run_no: run,
          answer_text: ans.text.slice(0, 20_000),
          mentioned: an.mentioned,
          position: an.position,
          competitors: an.competitors,
          cited_urls: ans.citedUrls,
          accuracy_flags: an.accuracyFlags,
          sentiment: an.sentiment,
          is_mock: ans.isMock,
        };
      } catch (err) {
        await e.emit("Oracle", "error", `${a.key} did not answer: ${(err as Error).message}`);
        return null;
      }
    })
  ).filter((r): r is Row => r !== null);
  if (rows.length) await db.from("ai_runs").insert(rows.map((r) => ({ site_id: site.id, ...r })));
  await e.status("Oracle", "idle", `Collected ${rows.length} answers`, { payload: { phase: "done" } });

  const real = rows.filter((r) => !r.is_mock);
  // Rival: source map from real answers.
  await e.handoff("Oracle", "Rival", "Rival is mapping the sources the assistants cited");
  const domains = new Map<string, number>();
  for (const r of real)
    for (const u of r.cited_urls) {
      try {
        const d = new URL(u).hostname.replace(/^www\./, "");
        domains.set(d, (domains.get(d) ?? 0) + 1);
      } catch {
        // ignore bad URLs
      }
    }
  const compDomains = profile.competitors.map((c) => c.domain ?? "").filter(Boolean);
  for (const [domain, n] of domains) {
    const { data: existing } = await db
      .from("source_map")
      .select("times_cited")
      .eq("site_id", site.id)
      .eq("domain", domain)
      .maybeSingle();
    await db.from("source_map").upsert(
      {
        site_id: site.id,
        domain,
        times_cited: (existing?.times_cited ?? 0) + n,
        kind: sourceKind(domain, profile.domain, compDomains),
      },
      { onConflict: "site_id,domain" },
    );
  }
  await e.status(
    "Rival",
    "idle",
    real.length ? `${domains.size} sources mapped` : "Only sample answers so far: no sources mapped",
    { payload: { phase: "done" } },
  );

  // Strategist: one ticket per missed prompt, with a reason (real answers only).
  const { data: pages } = await db.from("pages").select("id, url").eq("site_id", site.id).limit(500);
  const { data: snaps } = await db
    .from("page_snapshots")
    .select("page_id, title, h1, created_at")
    .eq("site_id", site.id)
    .eq("ua", "human")
    .order("created_at", { ascending: false })
    .limit(1000);
  const latest = new Map<string, { title: string | null; h1: string[] }>();
  for (const s of snaps ?? []) if (!latest.has(s.page_id)) latest.set(s.page_id, s);
  const { count: factBlocks } = await db
    .from("issues")
    .select("id", { count: "exact", head: true })
    .eq("site_id", site.id)
    .eq("rule_id", "R017")
    .in("status", ["open", "regressed"]);
  const siteInfo = {
    pages: (pages ?? []).map((p) => ({
      url: p.url,
      title: latest.get(p.id)?.title ?? null,
      h1: latest.get(p.id)?.h1?.[0] ?? null,
    })),
    hasFactBlocks: (factBlocks ?? 0) === 0,
    domain: profile.domain,
  };
  const tickets: Record<string, unknown>[] = [];
  for (const p of prompts ?? []) {
    const answers = real.filter((r) => r.prompt_id === p.id);
    if (!answers.length) continue;
    const mentions = answers.filter((a) => a.mentioned).length;
    const wrong = answers.find((a) => (a.accuracy_flags as unknown[]).length > 0);
    const missed = !p.is_brand && mentions < answers.length / 2;
    if (!missed && !wrong) continue;
    const pick = wrong ?? answers.find((a) => !a.mentioned)!;
    const reason = missReason(
      { text: p.text, isBrand: p.is_brand },
      {
        mentioned: !!pick.mentioned && !wrong,
        position: pick.position,
        competitors: pick.competitors,
        citesClient: false,
        sentiment: "neutral",
        accuracyFlags: pick.accuracy_flags as never,
      },
      { citedUrls: pick.cited_urls },
      siteInfo,
    );
    if (!reason) continue;
    const title = wrong
      ? `AI assistants state wrong facts when asked "${p.text}"`
      : `AI assistants do not name you for "${p.text}" (${mentions} of ${answers.length} answers)`;
    await db.from("issues").upsert(
      {
        site_id: site.id,
        rule_id: reason.ruleId,
        fingerprint: `${reason.ruleId}-oracle-${p.id}`,
        severity: reason.ruleId === "R023" ? "critical" : p.intent === "discovery" ? "high" : "medium",
        title_plain: `${title}. ${reason.reasonPlain}`.slice(0, 400),
        evidence: {
          urls: [...new Set(answers.flatMap((a) => a.cited_urls))].slice(0, 10),
          snippets: answers.slice(0, 3).map((a) => ({
            label: `${a.assistant} answer, run ${a.run_no}`,
            text: a.answer_text.slice(0, 400),
          })),
          numbers: { answers: answers.length, mentions },
          verified: true,
        },
        verified: true,
        status: "open",
        owner_agent: reason.agent,
        last_seen_at: new Date().toISOString(),
      },
      { onConflict: "site_id,fingerprint" },
    );
    tickets.push({ prompt: p.text, rule: reason.ruleId, reason: reason.reasonPlain });
    await e.emit("Strategist", "finding", `${reason.agent}: ${title}`, {
      foundDelta: 1,
      payload: { rule: reason.ruleId },
    });
  }

  // Scores and T09 (answers changed since the last panel).
  if (real.length) {
    const nonBrand = new Set((prompts ?? []).filter((p) => !p.is_brand).map((p) => p.id));
    const sov = aiShareOfVoice(
      real.map((r) => ({ isBrand: !nonBrand.has(r.prompt_id), mentioned: r.mentioned })),
    );
    const cite = citationShare(
      real.map((r) => ({ citedUrls: r.cited_urls })),
      profile.domain,
    );
    await db
      .from("scores_daily")
      .upsert(
        { site_id: site.id, date: new Date().toISOString().slice(0, 10), ai_sov: sov, citation_share: cite },
        { onConflict: "site_id,date" },
      );
    const { data: prevScore } = await db
      .from("scores_daily")
      .select("ai_sov, date")
      .eq("site_id", site.id)
      .not("ai_sov", "is", null)
      .lt("date", new Date().toISOString().slice(0, 10))
      .order("date", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (
      prevScore &&
      sov !== null &&
      prevScore.ai_sov !== null &&
      Math.abs(Number(prevScore.ai_sov) - sov) >= 5
    ) {
      await db.from("events").insert({
        site_id: site.id,
        source: "oracle",
        type: "ai_answers_changed",
        payload: { before: prevScore.ai_sov, after: sov },
      });
      await e.emit("Oracle", "metric", `AI share of voice moved from ${prevScore.ai_sov}% to ${sov}%`, {
        payload: { trigger: "T09" },
      });
    }
  }
  await e.status(
    "Strategist",
    "idle",
    tickets.length
      ? `${tickets.length} new tickets from AI answers`
      : real.length
        ? "No new gaps in AI answers"
        : "Sample answers only: no tickets created",
    { payload: { phase: "done" } },
  );
  return { answers: rows.length, real: real.length, tickets };
}
