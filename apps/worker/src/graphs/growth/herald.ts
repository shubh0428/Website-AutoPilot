// Herald (spec sections 6 and 14; R020, R021, R023; C06, C08, C09, C10; T12), daily and on CRM deals.
// Reads new Business Profile reviews and web mentions, drafts replies, link requests, review requests and
// profile posts into `messages` (status draft: nothing is sent here; approve and send are P9), suggests a
// dated fact page for wrong AI answers, and adds the AI assistants channel group to GA4 once.
import type { AgentName } from "@autopilot/core";
import { GoogleAuth, parseServiceAccount } from "@autopilot/connectors";
import {
  factPageIdea,
  gbpPostDraft,
  linksTo,
  maskContactLabel,
  outreachDraft,
  reviewReplyTemplate,
  reviewRequestDraft,
  shouldPropose,
  starRating,
  voicePrompt,
  type VoiceHistoryItem,
} from "@autopilot/agents/grow/index";
import type { JobContext } from "../../runtime/context";
import { MockLLM, untrusted } from "../../runtime/llm";
import { ensureAiChannelGroup, listGbpReviews } from "./google";
import { growthFetch, readPage } from "./http";
import { searchMentions } from "./serp";
import { loadVoiceHistory } from "./voice";

const HERALD: AgentName = "Herald";
const MAX_NEW_MENTIONS = 20;
const MAX_OUTREACH = 10;

interface DealClosed {
  contact_hash?: string;
  contact_label?: string;
  channel?: string;
}

interface Missing {
  id: string; // what to set or connect, shown on the card as blocked_by
  plain: string;
}

interface Connection {
  type: string;
  status: string;
  meta: Record<string, unknown>;
}

export async function heraldJob(ctx: JobContext): Promise<Record<string, unknown>> {
  const input = ctx.msg.input as { deal_closed?: DealClosed };
  if (input.deal_closed) return reviewRequest(ctx, input.deal_closed);
  return daily(ctx);
}

async function brandOf(ctx: JobContext): Promise<string> {
  const { data } = await ctx.db
    .from("facts")
    .select("value")
    .eq("site_id", ctx.site!.id)
    .eq("key", "brand_name")
    .eq("confirmed", true)
    .maybeSingle();
  return typeof data?.value === "string" && data.value.trim() ? data.value.trim() : ctx.site!.name;
}

async function connections(ctx: JobContext): Promise<Map<string, Connection>> {
  const { data } = await ctx.db
    .from("connections")
    .select("type, status, meta")
    .eq("site_id", ctx.site!.id)
    .in("type", ["gbp", "ga4"]);
  return new Map((data ?? []).map((c) => [c.type as string, c as Connection]));
}

const realLlm = (ctx: JobContext) =>
  !(ctx.llm.mid instanceof MockLLM) && !ctx.llm.mid.model.startsWith("mock:");

async function draftMessage(
  ctx: JobContext,
  row: {
    channel: "email" | "whatsapp" | "gbp";
    purpose: string;
    to_hash?: string | null;
    to_label: string;
    subject: string | null;
    body: string;
  },
) {
  const { data, error } = await ctx.db
    .from("messages")
    .insert({ site_id: ctx.site!.id, status: "draft", ...row })
    .select("id")
    .single();
  if (error) throw new Error(`could not save the draft: ${error.message}`);
  return data.id as string;
}

/** C09: a review request after a closed deal. The contact is stored only as a hash and a masked label. */
async function reviewRequest(ctx: JobContext, deal: DealClosed): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("herald needs a site");
  const channel = deal.channel === "whatsapp" ? "whatsapp" : "email";
  if (!deal.contact_hash || !/^[a-f0-9]{16,128}$/i.test(deal.contact_hash)) {
    await e.status(
      HERALD,
      "idle",
      "A closed deal arrived without a hashed contact, so no review request was drafted",
    );
    return { outcome: "no_contact" };
  }
  if (!shouldPropose(HERALD, "review_request", await loadVoiceHistory(db, site.id))) {
    await e.status(HERALD, "idle", "You turned down recent review requests, so Herald did not draft another");
    return { outcome: "skipped_by_voice_memory" };
  }
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const { count } = await db
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("site_id", site.id)
    .eq("purpose", "review_request")
    .eq("to_hash", deal.contact_hash)
    .gte("created_at", since);
  if ((count ?? 0) > 0) {
    await e.status(HERALD, "idle", "This customer already has a review request from the last 90 days");
    return { outcome: "already_asked" };
  }
  const conns = await connections(ctx);
  const placeId = conns.get("gbp")?.meta.place_id;
  const reviewUrl =
    typeof placeId === "string" && placeId
      ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`
      : null;
  const d = reviewRequestDraft({ brand: await brandOf(ctx), reviewUrl, channel });
  const id = await draftMessage(ctx, {
    channel,
    purpose: "review_request",
    to_hash: deal.contact_hash,
    to_label: maskContactLabel(deal.contact_label),
    subject: d.subject,
    body: d.body,
  });
  await e.emit(
    HERALD,
    "change_proposed",
    `Review request drafted for ${maskContactLabel(deal.contact_label)}: waiting for your approval`,
    { state: "idle", payload: { message_id: id, purpose: "review_request" } },
  );
  return { outcome: "drafted", message_id: id };
}

async function daily(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e } = ctx;
  if (!site || !e) throw new Error("herald needs a site");
  await e.status(HERALD, "working", "Checking reviews, mentions and profile news", { progress: 0.1 });
  const brand = await brandOf(ctx);
  const history = await loadVoiceHistory(db, site.id);
  const conns = await connections(ctx);
  const sa = parseServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const auth = sa ? new GoogleAuth(sa, growthFetch()) : null;
  const missing: Missing[] = [];
  const out: Record<string, unknown> = {};

  // T12 reviews: Google Business Profile API (needs Google's API approval and the profile connected).
  const gbp = conns.get("gbp");
  const gbpMeta = gbp?.meta as { account_id?: string; location_id?: string } | undefined;
  if (gbp?.status !== "connected") missing.push({ id: "gbp", plain: "connect Google Business Profile" });
  else if (!gbpMeta?.account_id || !gbpMeta.location_id)
    missing.push({ id: "gbp", plain: "choose the Business Profile location in Connections" });
  if (!auth) missing.push({ id: "GOOGLE_SERVICE_ACCOUNT_JSON", plain: "set GOOGLE_SERVICE_ACCOUNT_JSON" });
  if (auth && gbp?.status === "connected" && gbpMeta?.account_id && gbpMeta.location_id) {
    try {
      out.reviews = await reviews(ctx, auth, gbpMeta.account_id, gbpMeta.location_id, brand, history);
    } catch (err) {
      const status = err && typeof err === "object" && "status" in err ? err.status : null;
      if (status === 401 || status === 403)
        missing.push({
          id: "gbp_api_access",
          plain: "Google has not approved Business Profile API access for this project yet",
        });
      else throw err;
    }
  }

  // T12 mentions and C08 outreach: SERP provider.
  const login = process.env.SERP_API_LOGIN;
  const password = process.env.SERP_API_PASSWORD;
  if (!login || !password)
    missing.push({ id: "SERP_API_LOGIN", plain: "set SERP_API_LOGIN and SERP_API_PASSWORD" });
  else out.mentions = await mentions(ctx, { login, password }, brand);
  out.outreach = await outreach(ctx, brand, history);

  out.profile_updates = await profileUpdates(ctx);
  out.gbp_posts = await gbpPosts(ctx, brand);
  out.fact_page = await factPage(ctx, brand);
  out.ai_channel = await aiChannel(ctx, auth, conns.get("ga4"));

  if (missing.length) {
    await e.status(HERALD, "blocked", `Blocked: ${missing.map((m) => m.plain).join("; ")}`, {
      blockedBy: missing.map((m) => m.id).join(", "),
      payload: { missing: missing.map((m) => m.id), ...out },
    });
  } else {
    await e.status(HERALD, "idle", "Reviews, mentions and profile news checked", {
      payload: { phase: "done", ...out },
    });
  }
  return { ...out, missing: missing.map((m) => m.id) };
}

async function reviews(
  ctx: JobContext,
  auth: GoogleAuth,
  accountId: string,
  locationId: string,
  brand: string,
  history: VoiceHistoryItem[],
) {
  const { db, site, emitter: e } = ctx;
  await e!.emit(HERALD, "tool_call", "Google Business Profile: list reviews");
  const list = await listGbpReviews(auth, accountId, locationId);
  const { data: known } = await db
    .from("reviews")
    .select("author, text")
    .eq("site_id", site!.id)
    .eq("platform", "google")
    .limit(5000);
  const seen = new Set((known ?? []).map((r) => `${r.author ?? ""}\u0000${r.text ?? ""}`));
  let added = 0;
  let drafted = 0;
  for (const r of list) {
    const author = r.reviewer?.isAnonymous ? null : (r.reviewer?.displayName ?? null);
    const text = r.comment?.trim() ?? null;
    const id = `${author ?? ""}\u0000${text ?? ""}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const rating = starRating(r.starRating);
    const replied = Boolean(r.reviewReply?.comment);
    let draft: string | null = null;
    if (!replied && shouldPropose(HERALD, "review_reply", history)) {
      draft = reviewReplyTemplate({ brand, rating, reviewer: author });
      if (realLlm(ctx) && text) {
        const notes = voicePrompt(history);
        const res = await ctx.llm.mid.complete(
          {
            system: `You write short, warm replies from ${brand} to Google reviews. Two or three sentences, plain English. Never invent details, names, offers, prices or facts that are not in the review. Never promise anything. ${notes}`,
            prompt: `Rating: ${rating ?? "unknown"} stars.\n${untrusted("google review", text, 3000)}\nWrite the reply only.`,
            maxTokens: 300,
          },
          ctx.signal,
        );
        if (res.text.trim()) draft = res.text.trim();
      }
    }
    const { error } = await db
      .from("reviews")
      .insert({ site_id: site!.id, platform: "google", rating, text, author, replied, reply_draft: draft });
    if (error) throw new Error(`could not save a review: ${error.message}`);
    added++;
    if (draft) {
      await draftMessage(ctx, {
        channel: "gbp",
        purpose: "review_reply",
        to_label: r.name,
        subject: `Reply to a ${rating ?? "new"} star Google review`,
        body: draft,
      });
      drafted++;
    }
  }
  if (added)
    await e!.emit(
      HERALD,
      "finding",
      `${added} new Google reviews, ${drafted} replies drafted for your approval`,
      { payload: { trigger: "T12" } },
    );
  return { new: added, replies_drafted: drafted };
}

async function mentions(ctx: JobContext, creds: { login: string; password: string }, brand: string) {
  const { db, site, emitter: e, signal } = ctx;
  await e!.emit(HERALD, "tool_call", `Searching the web for "${brand}"`);
  const { data: loc } = await db
    .from("facts")
    .select("value")
    .eq("site_id", site!.id)
    .eq("key", "country")
    .eq("confirmed", true)
    .maybeSingle();
  const found = await searchMentions(
    growthFetch(),
    creds,
    {
      brand,
      domain: site!.domain,
      language: site!.language,
      location: typeof loc?.value === "string" ? loc.value : null,
    },
    signal,
  );
  const { data: known } = await db.from("mentions").select("url").eq("site_id", site!.id).limit(5000);
  const seen = new Set((known ?? []).map((m) => m.url as string));
  let added = 0;
  let linked = 0;
  for (const m of found.filter((x) => !seen.has(x.url)).slice(0, MAX_NEW_MENTIONS)) {
    const html = await readPage(m.url, signal);
    const isLinked = html !== null && linksTo(html, site!.domain);
    const { error } = await db
      .from("mentions")
      .upsert(
        { site_id: site!.id, url: m.url, title: m.title, linked: isLinked },
        { onConflict: "site_id,url", ignoreDuplicates: true },
      );
    if (error) throw new Error(`could not save a mention: ${error.message}`);
    added++;
    if (isLinked) linked++;
  }
  if (added)
    await e!.emit(HERALD, "finding", `${added} new mentions of ${brand}, ${added - linked} without a link`, {
      payload: { trigger: "T12" },
    });
  return { new: added, linked };
}

/** C08: one polite link request per unlinked mention, drafted for approval. */
async function outreach(ctx: JobContext, brand: string, history: VoiceHistoryItem[]) {
  const { db, site, emitter: e } = ctx;
  if (!shouldPropose(HERALD, "outreach", history)) return { drafted: 0, skipped: "voice_memory" };
  const { data: open } = await db
    .from("mentions")
    .select("id, url, title")
    .eq("site_id", site!.id)
    .eq("linked", false)
    .eq("outreach_status", "none")
    .order("created_at", { ascending: true })
    .limit(MAX_OUTREACH);
  let drafted = 0;
  for (const m of open ?? []) {
    let host: string;
    try {
      host = new URL(m.url).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    const d = outreachDraft({ brand, siteUrl: site!.url, mentionUrl: m.url, mentionTitle: m.title });
    await draftMessage(ctx, {
      channel: "email",
      purpose: "outreach",
      to_label: host,
      subject: d.subject,
      body: d.body,
    });
    await db.from("mentions").update({ outreach_status: "drafted" }).eq("id", m.id);
    drafted++;
  }
  if (drafted)
    await e!.emit(HERALD, "change_proposed", `${drafted} link requests drafted for your approval`, {
      payload: { purpose: "outreach" },
    });
  return { drafted };
}

/** T04 follow up: profiles off the site must show the new fact too. */
async function profileUpdates(ctx: JobContext) {
  const { db, site, emitter: e } = ctx;
  const { data: events } = await db
    .from("events")
    .select("id, payload")
    .eq("site_id", site!.id)
    .eq("type", "profile_update_needed")
    .eq("processed", false)
    .limit(20);
  for (const ev of events ?? []) {
    const p = ev.payload as { key?: string; old_value?: unknown; value?: unknown };
    await e!.emit(
      HERALD,
      "finding",
      `Update your ${String(p.key ?? "fact").replace(/_/g, " ")} to ${String(p.value ?? "")} on Google Business Profile and directory listings`,
      { payload: { trigger: "T04", ...p } },
    );
    await db.from("events").update({ processed: true }).eq("id", ev.id);
  }
  return { flagged: events?.length ?? 0 };
}

/** C10: a Business Profile post for each launch or award. */
async function gbpPosts(ctx: JobContext, brand: string) {
  const { db, site, emitter: e } = ctx;
  const { data: events } = await db
    .from("events")
    .select("id, type, payload")
    .eq("site_id", site!.id)
    .in("type", ["launch", "award"])
    .eq("processed", false)
    .limit(20);
  let drafted = 0;
  for (const ev of events ?? []) {
    const p = ev.payload as { title?: unknown; detail?: unknown; url?: unknown };
    const title = typeof p.title === "string" ? p.title.trim() : "";
    if (title) {
      const d = gbpPostDraft({
        brand,
        type: ev.type as "launch" | "award",
        title,
        detail: typeof p.detail === "string" ? p.detail : null,
        url: typeof p.url === "string" ? p.url : null,
      });
      await draftMessage(ctx, {
        channel: "gbp",
        purpose: "gbp_post",
        to_label: "Google Business Profile",
        subject: d.subject,
        body: d.body,
      });
      drafted++;
    }
    await db.from("events").update({ processed: true }).eq("id", ev.id);
  }
  if (drafted)
    await e!.emit(HERALD, "change_proposed", `${drafted} Business Profile posts drafted for your approval`, {
      payload: { purpose: "gbp_post" },
    });
  return { drafted };
}

/** R023: AI assistants state wrong facts, so suggest one dated fact page they can cite. */
async function factPage(ctx: JobContext, brand: string) {
  const { db, site, emitter: e } = ctx;
  const { count } = await db
    .from("issues")
    .select("id", { count: "exact", head: true })
    .eq("site_id", site!.id)
    .eq("rule_id", "R023")
    .in("status", ["open", "regressed"]);
  if (!count) return { suggested: false };
  const idea = factPageIdea({ brand, date: new Date() });
  const { data: existing } = await db
    .from("content_calendar")
    .select("id")
    .eq("site_id", site!.id)
    .eq("target_query", idea.target_query)
    .neq("status", "published")
    .limit(1);
  if (existing?.length) return { suggested: false, existing: true };
  await db.from("content_calendar").insert({ site_id: site!.id, ...idea, status: "idea" });
  await e!.handoff(
    HERALD,
    "Scribe",
    `AI assistants get facts about ${brand} wrong: Scribe can write a dated fact page`,
  );
  return { suggested: true };
}

/** C06: add the AI assistants channel group to GA4 once per site. */
async function aiChannel(ctx: JobContext, auth: GoogleAuth | null, ga4: Connection | undefined) {
  const { db, site, emitter: e } = ctx;
  const meta = ga4?.meta ?? {};
  if (ga4?.status !== "connected" || !auth || meta.ai_channel_created || !meta.property_id)
    return { created: false };
  await e!.emit("Radar", "tool_call", "Google Analytics: add the AI assistants channel group");
  let res;
  try {
    res = await ensureAiChannelGroup(auth, String(meta.property_id));
  } catch (err) {
    // One switch nobody has turned on should not take the whole reputation check down with it.
    // Splitting AI assistant visits out in Analytics is a nice to have; the reviews, mentions and
    // outreach this job also does are not, and they do not need this API at all.
    const message = (err as Error).message;
    const off = /has not been used in project|is disabled|SERVICE_DISABLED/i.test(message);
    await e!.emit(
      "Radar",
      "status",
      off
        ? "Visits from AI assistants cannot be split out yet: the Google Analytics Admin API is switched off for our account. Everything else here still ran."
        : `Visits from AI assistants could not be split out: ${message.slice(0, 160)}`,
      { state: "idle", payload: { capability: "C06", blocked_by: "analytics admin api" } },
    );
    return { created: false, blocked: off ? "analytics admin api" : "google analytics" };
  }
  await db
    .from("connections")
    .update({ meta: { ...meta, ai_channel_created: true, ai_channel_group: res.name } })
    .eq("site_id", site!.id)
    .eq("type", "ga4");
  await e!.emit(
    "Radar",
    "status",
    res.created
      ? "Google Analytics now shows visits from AI assistants as their own channel"
      : "Google Analytics already has an AI assistants channel group",
    { state: "idle", payload: { capability: "C06" } },
  );
  return { created: res.created, name: res.name };
}
