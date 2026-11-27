// The full fix pipeline on the LOCAL demo site, with mock GitHub and Vercel (nothing leaves this machine):
// an agent drafts a fix and opens a pull request, Judge checks the preview, and the fix waits for YOU in
// the Approval queue. After you approve: Courier merges and publishes, Radar tells the Search Console and
// IndexNow mocks, Sentinel watches. One of the three fixes carries a deliberate slow down, so Sentinel
// rolls it back after release. Reject one to see that path too.
import { admin, APP, log, readState, signInLink, sleep, workerUp } from "./lib";
import { draftFix, fixableIssues, type FixRow } from "./pipeline";

const state = readState();
if (!state?.seeded || !(await workerUp())) {
  console.error("Start the demo first: bash scripts/demo-up.sh");
  process.exit(1);
}
const site = state.siteId;
const issues = await fixableIssues(site);
if (!issues.length) {
  console.info(
    "  Every problem with an automatic fix already has one in progress. Approve or reject those first.",
  );
  process.exit(0);
}

console.info("\n  Drafting three fixes (each takes about 20 seconds)...");
const drafted: (FixRow & { slow: boolean })[] = [];
for (const issue of issues) {
  if (drafted.length === 3) break;
  const slow = drafted.length === 2;
  const fix = await draftFix(site, issue.id, slow ? "slow_after_release" : undefined);
  if (fix?.status !== "awaiting_approval") continue;
  drafted.push({ ...fix, slow });
  log(`${fix.agent} drafted "${fix.title_plain}" (${fix.tier}), Judge passed, waiting for you.`);
}
if (!drafted.length) {
  console.info("  No fix could be drafted right now. Check .demo/logs/worker.log");
  process.exit(1);
}

const approvals = `/${state.slug}/sites/${site}/approvals`;
console.info(`
  Now open the Approval queue: ${APP}${approvals}
  (one click sign in, valid about 1 hour: ${await signInLink(approvals)})

  Try this:
${drafted.map((f, i) => `   ${i + 1}. "${f.title_plain}": ${f.slow ? "APPROVE it. It slows the page after release, so Sentinel rolls it back about a minute later." : i === 0 ? "APPROVE it. It goes live, then Search Console and IndexNow (mocks) are told." : "REJECT it, with a short reason."}`).join("\n")}

  This window follows along. Press Ctrl+C to stop watching (the demo keeps running).
`);

const last = new Map<string, string>();
const since = new Date().toISOString();
const seen = new Set<string>();
for (let i = 0; i < 1200; i++) {
  const { data: rows } = await admin
    .from("fixes")
    .select("id, status, title_plain")
    .in(
      "id",
      drafted.map((d) => d.id),
    );
  for (const r of rows ?? []) {
    if (last.get(r.id) !== r.status) {
      if (last.has(r.id)) log(`"${r.title_plain}": ${r.status.replace(/_/g, " ")}`);
      last.set(r.id, r.status);
    }
  }
  const { data: events } = await admin
    .from("agent_events")
    .select("id, agent, message_plain")
    .eq("site_id", site)
    .gte("created_at", since)
    .in("agent", ["Courier", "Radar", "Sentinel"])
    .order("created_at")
    .limit(100);
  for (const e of events ?? []) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    log(`  ${e.agent}: ${e.message_plain}`);
  }
  const done = (rows ?? []).every((r) => ["live", "rolled_back", "failed"].includes(r.status));
  const slowFix = drafted.find((d) => d.slow);
  const slowSettled = !slowFix || ["rolled_back", "failed"].includes(last.get(slowFix.id) ?? "");
  if (done && slowSettled) {
    console.info(
      "\n  All three are settled. See them under Changes:",
      `${APP}/${state.slug}/sites/${site}/changes\n`,
    );
    process.exit(0);
  }
  await sleep(2000);
}
console.info("  Stopped watching after 40 minutes. Anything still waiting stays in the Approval queue.");
process.exit(0);
