// Fills a LOCAL demo site so every dashboard screen has something to show in screenshots and manual QA.
// Real parts: the site is the local fixture site, scanned by the real worker (issues, pages, scores).
// Sample parts (clearly labelled): fixes, approvals, AI answers (is_mock = true), content ideas, a report.
// Usage: pnpm tsx scripts/seed-demo.ts --base http://localhost:3100 --out .auth/demo.json
import { writeFileSync } from "node:fs";
import { useLocalSupabaseEnv } from "./lib/local-env";
import { createTestSession } from "./lib/test-session";
import { startFixtureSite } from "./fixture-site";
import { createClient } from "@supabase/supabase-js";
// The worker reads its env lazily (on first db() call), so importing it before useLocalSupabaseEnv() is safe.
import { processRecord, readOne } from "../apps/worker/src/runtime/consumer";

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1]! : d;
};
const base = arg("base", "http://localhost:3100");
const out = arg("out", ".auth/demo.json");
const port = Number(arg("port", "4600"));

const local = useLocalSupabaseEnv();
process.env.LLM_MOCK = "1";
process.env.DEMO_STEP_MS = "20";

const admin = createClient(local.apiUrl, local.serviceRoleKey, { auth: { persistSession: false } });

const fixture = await startFixtureSite(port).catch(() => ({
  origin: `http://localhost:${port}`,
  server: null,
}));
const session = await createTestSession({
  base,
  out,
  siteUrl: fixture.origin + "/",
  orgName: "Studio Nord",
  email: `demo+${Date.now()}@example.com`,
});
const siteId = session.siteId;

// 1. Real full scan of the fixture site through the worker.
const { data: run } = await admin.rpc("request_job", {
  _site: siteId,
  _job_type: "full_scan",
  _input: { maxPages: 25 },
});
for (let i = 0; i < 10; i++) {
  const rec = await readOne("scan");
  if (!rec) break;
  await processRecord("scan", rec);
  const { data } = await admin.from("agent_runs").select("status").eq("id", run).single();
  if (data?.status === "succeeded" || data?.status === "failed") break;
}

// 2. Facts, a conflict, competitors, brand kit, connections.
await admin.from("facts").upsert(
  [
    {
      site_id: siteId,
      key: "brand_name",
      value: "Studio Nord",
      confirmed: true,
      source_url: fixture.origin + "/",
    },
    {
      site_id: siteId,
      key: "phone",
      value: "+45 31 22 40 18",
      confirmed: true,
      source_url: fixture.origin + "/contact",
    },
    {
      site_id: siteId,
      key: "office_address",
      value: "Nyhavn 17, 1051 Copenhagen",
      confirmed: false,
      source_url: fixture.origin + "/contact",
    },
    { site_id: siteId, key: "team_size", value: 6, confirmed: false, source_url: fixture.origin + "/about" },
    {
      site_id: siteId,
      key: "founded",
      value: "2015",
      confirmed: true,
      source_url: fixture.origin + "/about",
    },
  ],
  { onConflict: "site_id,key" },
);
await admin.from("fact_conflicts").insert({
  site_id: siteId,
  key: "team_size",
  values: [
    { value: "6 designers", where_found: [fixture.origin + "/about"] },
    { value: "8 designers", where_found: [fixture.origin + "/services"] },
  ],
});
await admin.from("competitors").upsert(
  [
    { site_id: siteId, name: "Nordlys Interiors", domain: "nordlys.example", source: "oracle" },
    { site_id: siteId, name: "Hygge Studio", domain: "hyggestudio.example", source: "user" },
  ],
  { onConflict: "site_id,domain" },
);
await admin.from("connections").upsert(
  [
    { site_id: siteId, type: "github", status: "not_connected" },
    { site_id: siteId, type: "vercel", status: "not_connected" },
    { site_id: siteId, type: "gsc", status: "not_connected" },
    { site_id: siteId, type: "email", status: "connected", meta: { approver: session.email } },
  ],
  { onConflict: "site_id,type" },
);

// 3. Sample fixes in each state, tied to real issues from the scan.
const { data: issues } = await admin
  .from("issues")
  .select("id, rule_id, title_plain, page_url")
  .eq("site_id", siteId)
  .limit(12);
const pick = (rule: string) => issues?.find((i) => i.rule_id === rule) ?? issues?.[0];
const fixes = [
  {
    rule: "R014",
    agent: "Lantern",
    tier: "green",
    status: "awaiting_approval",
    title: "Describe 2 images for search and screen readers",
  },
  {
    rule: "R011",
    agent: "Scribe",
    tier: "green",
    status: "awaiting_approval",
    title: "Rewrite the search title and description for /contact",
  },
  {
    rule: "R004",
    agent: "Gatekeeper",
    tier: "amber",
    status: "awaiting_approval",
    title: "Let Google and AI assistants read the public site",
  },
  {
    rule: "R031",
    agent: "Cartographer",
    tier: "red",
    status: "awaiting_approval",
    title: "Remove the private admin address from the sitemap",
  },
  {
    rule: "R018",
    agent: "Cartographer",
    tier: "green",
    status: "live",
    title: "Give AI assistants a map of the site in llms.txt",
  },
  {
    rule: "R029",
    agent: "Sprinter",
    tier: "green",
    status: "rolled_back",
    title: "Load below the fold images only when needed",
  },
];
for (const [n, f] of fixes.entries()) {
  const issue = pick(f.rule);
  const { data: fix } = await admin
    .from("fixes")
    .insert({
      site_id: siteId,
      issue_id: issue?.id,
      agent: f.agent,
      tier: f.tier,
      mode: "github",
      status: f.status,
      kind: "code",
      title_plain: f.title,
      why_plain: issue?.title_plain ?? "",
      branch: `autopilot/${f.rule.toLowerCase()}-sample-20261128`,
      pr_url: `https://github.com/studio-nord/site/pull/${40 + n}`,
      preview_url: `${fixture.origin}/`,
      diff_summary: {
        files: [
          { path: f.rule === "R018" ? "public/llms.txt" : "index.html", additions: 6 + n, deletions: n },
        ],
      },
      judge_report: {
        passed: true,
        summaryPlain: "Judge passed 8 checks on the preview.",
        checks: [
          {
            name: "Bot readable words: /",
            before: 114,
            after: 118,
            passed: true,
            detailPlain: "Bots read at least as much as before.",
          },
          {
            name: "No new serious problems",
            before: 3,
            after: 2,
            passed: true,
            detailPlain: "The problem library finds nothing new.",
          },
        ],
      },
      before_metrics: { botWords: 114, lighthousePerf: 88, schemaErrors: 0, lcpMs: 1900 },
      after_metrics:
        f.status === "awaiting_approval"
          ? {}
          : {
              botWords: 118,
              lighthousePerf: f.status === "rolled_back" ? 61 : 90,
              schemaErrors: 0,
              lcpMs: f.status === "rolled_back" ? 4200 : 1850,
            },
      live_at:
        f.status === "live" || f.status === "rolled_back"
          ? new Date(Date.now() - (n + 1) * 3600_000).toISOString()
          : null,
    })
    .select("id")
    .single();
  if (f.status === "awaiting_approval")
    await admin.from("approvals").insert({ site_id: siteId, fix_id: fix!.id, channel: "dashboard" });
  if (f.status === "live" || f.status === "rolled_back") {
    const { data: dep } = await admin
      .from("deploys")
      .insert({
        site_id: siteId,
        fix_id: fix!.id,
        provider: "vercel",
        deployment_id: `dpl_sample_${n}`,
        url: fixture.origin,
        state: "READY",
      })
      .select("id")
      .single();
    if (f.status === "rolled_back") {
      await admin.from("rollbacks").insert({
        site_id: siteId,
        deploy_id: dep!.id,
        fix_id: fix!.id,
        reason: "Largest content paint went from 1.9 s to 4.2 s after release",
        triggered_by: "sentinel",
        metrics: { lcpBefore: 1900, lcpAfter: 4200 },
      });
    }
  }
}

// 4. Sample AI answers (is_mock = true, shown as samples in the UI).
const { data: panel } = await admin
  .from("prompt_panels")
  .insert({ site_id: siteId, name: "Interior design, Copenhagen", language: "en", niche: "interior_design" })
  .select("id")
  .single();
const prompts = [
  { text: "Best interior designers in Copenhagen", intent: "discovery", is_brand: false },
  { text: "Who can design a modern living room in Copenhagen?", intent: "discovery", is_brand: false },
  { text: "Is Studio Nord a good interior designer?", intent: "brand", is_brand: true },
];
for (const p of prompts) {
  const { data: prompt } = await admin
    .from("prompts")
    .insert({ site_id: siteId, panel_id: panel!.id, ...p })
    .select("id")
    .single();
  for (const assistant of ["openai", "anthropic", "perplexity"]) {
    const mentioned = p.is_brand || assistant === "perplexity";
    await admin.from("ai_runs").insert({
      site_id: siteId,
      prompt_id: prompt!.id,
      assistant,
      run_no: 1,
      is_mock: true,
      answer_text: mentioned
        ? "Sample answer: Studio Nord and Nordlys Interiors are both known for calm Scandinavian homes in Copenhagen."
        : "Sample answer: Nordlys Interiors and Hygge Studio are often recommended for modern Copenhagen apartments.",
      mentioned,
      position: mentioned ? 1 : null,
      competitors: ["Nordlys Interiors", ...(mentioned ? [] : ["Hygge Studio"])],
      cited_urls: mentioned
        ? [`${fixture.origin}/about`, "https://nordlys.example/projects"]
        : ["https://nordlys.example/projects", "https://hyggestudio.example/"],
      sentiment: "neutral",
    });
  }
}
await admin.from("source_map").upsert(
  [
    { site_id: siteId, domain: "nordlys.example", times_cited: 7, kind: "competitor" },
    { site_id: siteId, domain: "hyggestudio.example", times_cited: 3, kind: "competitor" },
    { site_id: siteId, domain: "houzz.example", times_cited: 4, kind: "directory" },
    { site_id: siteId, domain: new URL(fixture.origin).hostname, times_cited: 2, kind: "own" },
  ],
  { onConflict: "site_id,domain" },
);

// 5. Content ideas and a sample weekly report.
await admin.from("content_calendar").insert([
  {
    site_id: siteId,
    topic: "What a full home design costs in Copenhagen",
    target_query: "interior design cost copenhagen",
    intent: "discovery",
    status: "idea",
  },
  {
    site_id: siteId,
    topic: "Small office fit outs: a 6 week plan",
    target_query: "small office interior designer copenhagen",
    intent: "local",
    status: "approved",
    publish_at: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  },
  {
    site_id: siteId,
    topic: "Nyhavn apartment case study",
    target_query: "nyhavn apartment renovation",
    intent: "product",
    status: "drafting",
  },
]);
await admin.from("reports").insert({
  site_id: siteId,
  period_start: new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10),
  period_end: new Date().toISOString().slice(0, 10),
  summary_plain: "Sample report: the first full scan found the problems below; nothing has gone live yet.",
});

writeFileSync(out.replace(/\.json$/, ".base.txt"), `/${session.slug}/sites/${siteId}`);
console.info(
  JSON.stringify({ base: `/${session.slug}/sites/${siteId}`, storage: out, email: session.email }),
);
fixture.server?.close();
process.exit(0);
