// Fills the LOCAL demo site with realistic data. Needs the worker running (scripts/demo-up.sh does this).
// Real, through the worker: the full scan (issues, pages, scores), one fix that went live, one fix that
// Sentinel rolled back, three fixes waiting for approval, the weekly report.
// Sample data, labelled in the app: 4 weeks of score history, AI answers (is_mock), facts with a conflict,
// competitors, the content calendar. Run again with --force to add another round.
import { ensureAccount } from "./account";
import { admin, log, ownerClient, requestJob, waitForRun, writeState } from "./lib";
import { approve, draftFix, fixableIssues, waitForFix } from "./pipeline";

const state = await ensureAccount();
if (state.seeded && !process.argv.includes("--force")) {
  log("Demo data is already there (use --force to add more).");
  process.exit(0);
}
const site = state.siteId;
const origin = "http://127.0.0.1:4700";
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

// 1. Real full scan of the demo site.
log("Scout, Lens and Doctor are scanning the demo site (about a minute)...");
const scan = await waitForRun(await requestJob(site, "full_scan", { maxPages: 20 }), 600_000);
if (scan !== "succeeded") throw new Error(`The full scan ended with "${scan}". Check .demo/logs/worker.log`);

// 2. Four weeks of scores with today's real scan at the end; the first day is the baseline.
const { data: today } = await admin
  .from("scores_daily")
  .select("bot_readability, site_health")
  .eq("site_id", site)
  .eq("date", day(0))
  .single();
const br = Number(today?.bot_readability ?? 62);
const sh = Number(today?.site_health ?? 70);
const history = Array.from({ length: 28 }, (_, i) => {
  const n = 28 - i; // 28 days ago up to yesterday
  const t = i / 27;
  return {
    site_id: site,
    date: day(n),
    is_baseline: n === 28,
    bot_readability: Math.max(5, Math.round(br - 18 * (1 - t))),
    site_health: Math.max(5, Math.round(sh - 14 * (1 - t))),
    ai_sov: Math.round(4 + 9 * t),
    citation_share: Math.round(2 + 6 * t),
    fact_conflicts: n > 10 ? 3 : 1,
    lcp_ms: Math.round(3400 - 1200 * t),
    avg_position: Number((24 - 9 * t).toFixed(1)),
  };
});
await admin.from("scores_daily").upsert(history, { onConflict: "site_id,date" });
await admin
  .from("scores_daily")
  .update({
    is_baseline: false,
    ai_sov: 13,
    citation_share: 8,
    fact_conflicts: 1,
    lcp_ms: 2200,
    avg_position: 15,
  })
  .eq("site_id", site)
  .eq("date", day(0));
log("Scores: 4 weeks of history with a baseline.");

// 3. Facts with a conflict, competitors, connections (GitHub, Vercel and Search Console are local mocks).
await admin.from("facts").upsert(
  [
    { site_id: site, key: "brand_name", value: "Studio Nord", confirmed: true, source_url: `${origin}/` },
    {
      site_id: site,
      key: "phone",
      value: "+45 31 22 40 18",
      confirmed: true,
      source_url: `${origin}/contact`,
    },
    { site_id: site, key: "founded", value: "2015", confirmed: true, source_url: `${origin}/about` },
    {
      site_id: site,
      key: "office_address",
      value: "Nyhavn 17, 1051 Copenhagen",
      confirmed: false,
      source_url: `${origin}/contact`,
    },
    { site_id: site, key: "team_size", value: 6, confirmed: false, source_url: `${origin}/about` },
  ],
  { onConflict: "site_id,key" },
);
await admin.from("fact_conflicts").insert({
  site_id: site,
  key: "team_size",
  values: [
    { value: "6 designers", where_found: [`${origin}/about`] },
    { value: "8 designers", where_found: [`${origin}/services`] },
  ],
});
await admin.from("competitors").upsert(
  [
    { site_id: site, name: "Nordlys Interiors", domain: "nordlys.example", source: "oracle" },
    { site_id: site, name: "Hygge Studio", domain: "hyggestudio.example", source: "user" },
  ],
  { onConflict: "site_id,domain" },
);
await admin.from("connections").upsert(
  [
    {
      site_id: site,
      type: "github",
      status: "connected",
      meta: { owner: "test-site", repo: "interior-design", mock: true },
    },
    { site_id: site, type: "vercel", status: "connected", meta: { project_id: "prj_mock", mock: true } },
    {
      site_id: site,
      type: "gsc",
      status: "connected",
      meta: { property: "sc-domain:127.0.0.1", sitemap: `${origin}/sitemap.xml`, mock: true },
    },
    { site_id: site, type: "email", status: "connected", meta: { approver: "demo.owner@example.com" } },
  ],
  { onConflict: "site_id,type" },
);
log("Facts (with a conflict on team size), competitors and connections.");

// 4. Sample AI answers, clearly marked as samples (is_mock).
const { data: panel } = await admin
  .from("prompt_panels")
  .insert({ site_id: site, name: "Interior design, Copenhagen", language: "en", niche: "interior_design" })
  .select("id")
  .single();
const prompts = [
  { text: "Best interior designers in Copenhagen", intent: "discovery", is_brand: false },
  { text: "Who can design a modern living room in Copenhagen?", intent: "discovery", is_brand: false },
  { text: "Small office fit out designer in Copenhagen", intent: "local", is_brand: false },
  { text: "Is Studio Nord a good interior designer?", intent: "brand", is_brand: true },
];
for (const p of prompts) {
  const { data: prompt } = await admin
    .from("prompts")
    .insert({ site_id: site, panel_id: panel!.id, ...p })
    .select("id")
    .single();
  for (const [k, assistant] of ["openai", "anthropic", "gemini", "perplexity"].entries()) {
    const mentioned = p.is_brand || (k + p.text.length) % 3 === 0;
    await admin.from("ai_runs").insert({
      site_id: site,
      prompt_id: prompt!.id,
      assistant,
      run_no: 1,
      is_mock: true,
      answer_text: mentioned
        ? "Sample answer: Studio Nord and Nordlys Interiors are both known for calm Scandinavian homes in Copenhagen. Studio Nord has worked on apartments around Nyhavn since 2015."
        : "Sample answer: Nordlys Interiors and Hygge Studio are often recommended for modern Copenhagen apartments and small offices.",
      mentioned,
      position: mentioned ? 1 + (k % 2) : null,
      competitors: ["Nordlys Interiors", ...(mentioned ? [] : ["Hygge Studio"])],
      cited_urls: mentioned
        ? [`${origin}/about`, "https://nordlys.example/projects"]
        : [
            "https://nordlys.example/projects",
            "https://hyggestudio.example/",
            "https://houzz.example/copenhagen",
          ],
      sentiment: mentioned ? "positive" : "neutral",
    });
  }
}
await admin.from("source_map").upsert(
  [
    { site_id: site, domain: "nordlys.example", times_cited: 9, kind: "competitor" },
    { site_id: site, domain: "hyggestudio.example", times_cited: 4, kind: "competitor" },
    { site_id: site, domain: "houzz.example", times_cited: 5, kind: "directory" },
    { site_id: site, domain: "127.0.0.1", times_cited: 3, kind: "own" },
  ],
  { onConflict: "site_id,domain" },
);
log("AI answers: 4 prompts x 4 assistants (marked as samples).");

// 5. Content calendar.
await admin.from("content_calendar").insert([
  {
    site_id: site,
    topic: "What a full home design costs in Copenhagen",
    target_query: "interior design cost copenhagen",
    intent: "discovery",
    status: "idea",
  },
  {
    site_id: site,
    topic: "Small office fit outs: a 6 week plan",
    target_query: "small office interior designer copenhagen",
    intent: "local",
    status: "approved",
    publish_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  },
  {
    site_id: site,
    topic: "Nyhavn apartment case study",
    target_query: "nyhavn apartment renovation",
    intent: "product",
    status: "drafting",
  },
  {
    site_id: site,
    topic: "Choosing oak or ash for a Nordic kitchen",
    target_query: "oak vs ash kitchen",
    intent: "discovery",
    status: "idea",
  },
]);
log("Content calendar: 4 ideas in different stages.");

// 6. Real fix pipeline: one fix goes live, one is rolled back by Sentinel, three wait for the owner.
const owner = await ownerClient(state.userId);
const issues = await fixableIssues(site);
const queue = [...issues];
const nextFix = async (hook?: "slow_after_release") => {
  while (queue.length) {
    const issue = queue.shift()!;
    const fix = await draftFix(site, issue.id, hook);
    if (fix?.status === "awaiting_approval") return fix;
  }
  return null;
};

log("Cartographer drafts a fix, Judge checks the preview, the owner approves, Courier publishes...");
const live = await nextFix();
if (live) {
  await approve(owner, live.id);
  const st = await waitForFix(live.id, ["live", "failed", "rolled_back"]);
  log(`"${live.title_plain}" is now ${st.replace(/_/g, " ")}.`);
}
log(
  "A second fix carries a deliberate slow down, so Sentinel rolls it back after release (about a minute)...",
);
const slow = await nextFix("slow_after_release");
if (slow) {
  await approve(owner, slow.id);
  await waitForFix(slow.id, ["live", "failed"]);
  const st = await waitForFix(slow.id, ["rolled_back", "failed"], 300_000);
  log(`"${slow.title_plain}" is now ${st.replace(/_/g, " ")}.`);
}
let pending = 0;
for (let i = 0; i < 3; i++) if (await nextFix()) pending++;
log(`${pending} fixes are waiting for your approval.`);

// 7. The weekly report, written by the real report job (emails are drafted, never sent).
await waitForRun(await requestJob(site, "report", {}), 120_000);
log("Weekly report written.");

writeState({ ...state, seeded: true });
log("Demo data ready.");
process.exit(0);
