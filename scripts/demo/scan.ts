// Real, read only scan of a public website from this machine, shown live on the Agent Floor of a LOCAL
// demo site. Scout crawls politely (robots.txt respected, one request per second, private paths never
// opened), Lens renders pages, Doctor runs the 32 rules. Autopilot stays off for this site, so no agent
// proposes or makes any change. Usage: pnpm tsx scripts/demo/scan.ts https://richkey.ae
import { ensureAccount } from "./account";
import { admin, APP, log, requestJob, signInLink, sleep, workerUp } from "./lib";

const raw = process.argv[2] ?? "https://richkey.ae";
let url: URL;
try {
  url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
} catch {
  console.error(`"${raw}" is not a web address.`);
  process.exit(1);
}
if (!(await workerUp())) {
  console.error("The worker is not running. Start the demo first: bash scripts/demo-up.sh");
  process.exit(1);
}
const maxPages = Number(process.env.SCAN_MAX_PAGES ?? 25);
const state = await ensureAccount();
const siteUrl = `${url.origin}/`;

let { data: site } = await admin
  .from("sites")
  .select("id")
  .eq("org_id", state.orgId)
  .eq("url", siteUrl)
  .maybeSingle();
if (!site) {
  const { data, error } = await admin
    .from("sites")
    .insert({
      org_id: state.orgId,
      url: siteUrl,
      domain: url.hostname,
      name: url.hostname,
      status: "onboarding",
      autopilot_enabled: false,
      onboarding_step: 8,
      onboarding_done_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`Could not add ${url.hostname}: ${error?.message}`);
  site = data;
}
// Read only: autopilot off, so nothing is ever proposed or changed on this site.
await admin.from("sites").update({ autopilot_enabled: false }).eq("id", site.id);

const floor = `/${state.slug}/sites/${site.id}/agents`;
const started = new Date().toISOString();
const run = await requestJob(site.id, "full_scan", { maxPages });
console.info(`
  Scanning ${siteUrl} (up to ${maxPages} pages, read only).
  Watch it live: ${APP}${floor}
  Not signed in? One click sign in (valid about 1 hour):
  ${await signInLink(floor)}
`);

const seen = new Set<string>();
for (let i = 0; i < 600; i++) {
  const [{ data: events }, { data: r }] = await Promise.all([
    admin
      .from("agent_events")
      .select("id, agent, message_plain")
      .eq("site_id", site.id)
      .gte("created_at", started)
      .in("agent", ["Conductor", "Scout", "Lens", "Doctor", "Strategist"])
      .in("kind", ["status", "finding", "handoff", "error"])
      .order("created_at")
      .limit(200),
    admin.from("agent_runs").select("status, output, error_plain").eq("id", run).single(),
  ]);
  for (const e of events ?? []) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    log(`${e.agent.padEnd(10)} ${e.message_plain}`);
  }
  if (r && ["succeeded", "failed", "cancelled"].includes(r.status)) {
    const out = (r.output ?? {}) as { newIssues?: number; pages?: number; durationMs?: number };
    const { count } = await admin
      .from("issues")
      .select("id", { count: "exact", head: true })
      .eq("site_id", site.id)
      .in("status", ["open", "regressed"]);
    console.info(
      r.status === "succeeded"
        ? `\n  Done in ${Math.round((out.durationMs ?? 0) / 1000)} s: ${count ?? 0} open problems. Open the Issues tab: ${APP}/${state.slug}/sites/${site.id}/issues\n`
        : `\n  The scan ${r.status}: ${r.error_plain ?? "see .demo/logs/worker.log"}\n`,
    );
    process.exit(r.status === "succeeded" ? 0 : 1);
  }
  await sleep(1500);
}
console.info("  Still running after 15 minutes; it continues in the background. Check the Agent Floor.");
process.exit(0);
