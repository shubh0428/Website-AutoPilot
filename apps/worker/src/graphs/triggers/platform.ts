// T11 Google or AI platform update (spec section 14): a daily global job fetches each official page in
// platform_watch, hashes its visible text and, when it changed, records the update and queues a full
// re-check of every site on autopilot (Strategist reviews the rules, Doctor re-checks the sites).
import type { JobContext } from "../../runtime/context";
import { Emitter } from "../../runtime/emitter";
import { politeFetch } from "../../sense/http";
import { recordEvent, requestJob, sha256, visibleText } from "./common";

interface Input {
  global?: boolean;
  /** Check only these platform_watch rows (manual re-checks and tests). */
  watch_ids?: string[];
  /** Re-check only these sites instead of every site on autopilot (manual re-checks and tests). */
  only_sites?: string[];
}

export async function platformWatchGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, signal } = ctx;
  const input = ctx.msg.input as Input;
  let q = db.from("platform_watch").select("id, url, label, content_hash");
  if (input.watch_ids?.length) q = q.in("id", input.watch_ids);
  const { data: rows, error } = await q;
  if (error) throw new Error(`platform_watch read failed: ${error.message}`);
  // Watching our suppliers' documentation is our engineering, spanning every client, so it is not
  // reported on the one client's dashboard this global job happens to be attached to.
  await e?.status(
    "Strategist",
    "working",
    `Checking ${rows?.length ?? 0} official Google and AI platform pages for changes`,
    { internal: true },
  );

  const changed: { id: string; url: string; label: string; hash: string }[] = [];
  const failed: string[] = [];
  for (const r of rows ?? []) {
    const res = await politeFetch(String(r.url), { signal, textOnly: true }).catch(() => null);
    if (!res || res.status >= 400) {
      failed.push(String(r.label));
      continue;
    }
    const hash = sha256(visibleText(res.body));
    const now = new Date().toISOString();
    const isChange = r.content_hash !== null && r.content_hash !== hash;
    await db
      .from("platform_watch")
      .update({ content_hash: hash, checked_at: now, ...(isChange ? { changed_at: now } : {}) })
      .eq("id", r.id);
    if (isChange) changed.push({ id: String(r.id), url: String(r.url), label: String(r.label), hash });
  }

  let rechecks = 0;
  for (const c of changed) {
    const fresh = await recordEvent(db, {
      siteId: null,
      source: "platform_watch",
      type: "platform_changed",
      payload: { url: c.url, label: c.label, content_hash: c.hash },
      dedupe: `t11:${c.id}:${c.hash}`,
    });
    if (!fresh) continue;
    let sq = db.from("sites").select("id").eq("autopilot_enabled", true).eq("kill_switch", false);
    if (input.only_sites?.length) sq = sq.in("id", input.only_sites);
    const { data: sites } = await sq;
    for (const s of sites ?? []) {
      await requestJob(
        db,
        String(s.id),
        "full_scan",
        { reason: "platform_update", platform: c.label, trigger: "T11" },
        `t11-${c.id}-${c.hash.slice(0, 16)}`,
      );
      const floor = s.id === site?.id && e ? e : new Emitter(db, String(s.id), null);
      await floor.emit(
        "Strategist",
        "finding",
        `${c.label} changed. Doctor will re-check your site against the latest rules`,
        { payload: { url: c.url } },
      );
      await floor.handoff("Strategist", "Doctor", "Doctor is re-checking the site after a platform update");
      rechecks++;
    }
  }

  await e?.status(
    "Strategist",
    "idle",
    changed.length
      ? `${changed.length} platform page${changed.length === 1 ? "" : "s"} changed; ${rechecks} site re-check${rechecks === 1 ? "" : "s"} queued`
      : "No Google or AI platform changes today",
    { internal: true, payload: { phase: "done", failed } },
  );
  return { checked: rows?.length ?? 0, changed: changed.map((c) => c.label), rechecks, failed };
}
