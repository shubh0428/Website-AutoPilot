// content graph (capability C01, plus C04 images; spec sections 11 and 15): Strategist picks an approved
// topic (or proposes ideas from search and AI gaps), Scribe writes the post, Marker adds BlogPosting
// schema, Sprinter optimises the image, Judge checks the copy, Courier drafts the row in the client's
// database and waits for approval. Publishing (flag flip, deploy hook, Google and Bing) runs in publish.
import type { Fact } from "@autopilot/core";
import {
  TIER_LABEL,
  cardMessage,
  hasDashes,
  needsApproval,
  effectiveTier,
  stripDashes,
} from "@autopilot/core";
import type { JobContext } from "../runtime/context";
import { shouldPropose, voicePrompt } from "@autopilot/agents";
import { loadVoiceHistory } from "./growth/voice";
import { databaseConnectorFor } from "../ship/db-platform";
import { NotConnectedError } from "../ship/platform";
import { notifyApprovers } from "../ship/notify";
import { optimiseBuffer, optimiseImage } from "../ship/images";
import { drawCover, imageKeyFor, type Cover, type CoverBrief } from "../ship/imagesmith";
import { flag } from "../env";
import type { ContentTableConfig } from "@autopilot/connectors";

export interface DraftPost {
  title: string;
  description: string;
  slug: string;
  bodyHtml: string;
}

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

/** Parses Scribe's answer (TITLE, DESCRIPTION, then the body) and falls back to the topic. */
export function parsePost(text: string, topic: string): DraftPost {
  const title = stripDashes(text.match(/^TITLE:\s*(.+)$/m)?.[1]?.trim() ?? topic);
  const description = stripDashes(
    text.match(/^DESCRIPTION:\s*(.+)$/m)?.[1]?.trim() ?? cardMessage(topic, 155),
  );
  const body = stripDashes(text.replace(/^(TITLE|DESCRIPTION):.*$/gm, "").trim());
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (p.startsWith("## ") ? `<h2>${p.slice(3)}</h2>` : `<p>${p.replace(/\n/g, " ")}</p>`));
  return { title, description, slug: slugify(title), bodyHtml: paragraphs.join("\n") };
}

export function blogPostingSchema(post: DraftPost, url: string, brand: string, image?: string) {
  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.description,
    url,
    datePublished: new Date().toISOString().slice(0, 10),
    author: { "@type": "Organization", name: brand },
    publisher: { "@type": "Organization", name: brand },
    ...(image ? { image } : {}),
  };
}

/**
 * One post, written with the column names the client's table really uses. Every site names these
 * differently, for example a body column called "content" or "body", so a part with no column is left
 * out rather than guessed: a wrong name fails the whole insert.
 */
export function postRow(
  table: ContentTableConfig,
  post: DraftPost,
  jsonld: unknown,
  image?: { url: string; alt: string },
): Record<string, unknown> {
  const col = table.columns ?? {};
  const row: Record<string, unknown> = { [table.slugColumn ?? "slug"]: post.slug };
  const put = (name: string | undefined, value: unknown) => {
    if (name) row[name] = value;
  };
  put(col.title ?? "title", post.title);
  put(col.description, post.description);
  put(col.body, post.bodyHtml);
  put(col.jsonld, jsonld);
  if (image) {
    put(col.imageUrl, image.url);
    put(col.imageAlt, image.alt);
  }
  return row;
}

export async function contentGraph(ctx: JobContext): Promise<Record<string, unknown>> {
  const { db, site, emitter: e, storage } = ctx;
  if (!site || !e) throw new Error("content needs a site");
  const input = ctx.msg.input as { calendar_id?: string; image_url?: string };

  // 1. Strategist: an approved topic, or new ideas from search and AI answer gaps.
  await e.status("Strategist", "thinking", "Choosing what to write next");
  let q = db
    .from("content_calendar")
    .select("id, topic, target_query, intent, status")
    .eq("site_id", site.id);
  q = input.calendar_id
    ? q.eq("id", input.calendar_id)
    : q.eq("status", "approved").order("publish_at", { ascending: true, nullsFirst: false });
  const { data: item } = await q.limit(1).maybeSingle();
  if (!item) {
    const { data: gaps } = await db
      .from("issues")
      .select("title_plain")
      .eq("site_id", site.id)
      .eq("rule_id", "R022")
      .eq("status", "open")
      .limit(5);
    const { data: queries } = await db
      .from("gsc_daily")
      .select("query, impressions, position")
      .eq("site_id", site.id)
      .gt("position", 8)
      .order("impressions", { ascending: false })
      .limit(5);
    const ideas = [
      ...(gaps ?? []).map((g) => g.title_plain.match(/"(.+?)"/)?.[1]).filter((x): x is string => !!x),
      ...(queries ?? []).map((r) => r.query),
    ];
    const { data: existing } = await db.from("content_calendar").select("topic").eq("site_id", site.id);
    const fresh = [...new Set(ideas)]
      .filter((t) => !(existing ?? []).some((x) => x.topic.toLowerCase() === t.toLowerCase()))
      .slice(0, 5);
    if (fresh.length)
      await db.from("content_calendar").insert(
        fresh.map((t) => ({
          site_id: site.id,
          topic: t,
          target_query: t,
          intent: "discovery",
          status: "idea",
        })),
      );
    await e.status(
      "Strategist",
      "idle",
      fresh.length
        ? `Suggested ${fresh.length} topics: approve one in Content to start writing`
        : "No approved topic to write yet",
      { payload: { phase: "done" } },
    );
    return { ideas: fresh };
  }

  // 2. Where the post goes. Snapshot batches are linked to the fix once it exists.
  let fixId: string | null = null;
  let db2;
  try {
    db2 = await databaseConnectorFor(db, storage, site.id, () => fixId);
  } catch (err) {
    if (err instanceof NotConnectedError) {
      await e.status("Courier", "blocked", err.message, { blockedBy: "database" });
      return { blocked: "database" };
    }
    throw err;
  }
  const table = db2.tables[0]!;

  // 3. Scribe writes. Without a real model, Scribe does not invent posts (unless tests allow it).
  if (ctx.llm.mid.model.startsWith("mock:") && !flag("CONTENT_ALLOW_MOCK")) {
    await e.status("Scribe", "blocked", "Scribe needs an AI key to write posts in your brand voice", {
      blockedBy: "anthropic",
    });
    return { blocked: "anthropic" };
  }
  // C14 brand voice memory: stop proposing posts the client keeps rejecting, and learn from their reasons.
  const history = await loadVoiceHistory(db, site.id);
  if (!shouldPropose("Scribe", "db_rows", history)) {
    await e.status(
      "Scribe",
      "idle",
      "Paused new posts: recent drafts were rejected. Tell Scribe what to change in Content.",
    );
    return { paused: "rejections" };
  }
  await db.from("content_calendar").update({ status: "drafting" }).eq("id", item.id);
  await e.handoff("Strategist", "Scribe", `Scribe is writing "${item.topic}"`);
  await e.status("Scribe", "working", `Writing "${item.topic}"`);
  const [{ data: factRows }, { data: kit }] = await Promise.all([
    db.from("facts").select("key, value, confirmed").eq("site_id", site.id).eq("confirmed", true),
    db.from("brand_kits").select("voice, colors, banned_claims").eq("site_id", site.id).maybeSingle(),
  ]);
  const facts = (factRows ?? []) as Fact[];
  const brand = String(facts.find((f) => f.key === "brand_name")?.value ?? site.name);
  const res = await ctx.llm.mid.complete({
    system:
      "You write helpful blog posts for a small business website in plain English. Use only the confirmed facts given; never invent prices, numbers, awards or claims. No em dashes or en dashes. Start with 'TITLE: ...' and 'DESCRIPTION: ...' (120 to 155 characters) on their own lines, then the post as paragraphs with '## ' subheadings. Include a short FAQ section answering the target question directly." +
      voicePrompt(history),
    prompt: `Brand: ${brand}\nTopic: ${item.topic}\nTarget question: ${item.target_query ?? item.topic}\nConfirmed facts:\n${facts.map((f) => `- ${f.key}: ${String(f.value)}`).join("\n")}\nVoice: ${JSON.stringify(kit?.voice ?? {})}\nAvoid: ${(kit?.banned_claims ?? []).join("; ") || "none"}`,
    maxTokens: 2500,
  });
  const post = parsePost(res.text, item.topic);
  const url = table.urlPattern
    ? table.urlPattern.replace("{slug}", post.slug)
    : `${site.url.replace(/\/$/, "")}/blog/${post.slug}`;

  // 4. Imagesmith draws the lead picture (C04), then Sprinter optimises it.
  //
  // A picture passed in is used as it stands: somebody chose it on purpose. Otherwise one is drawn
  // from the client's own brand kit, and if they have given us no picture key the piece simply goes
  // out without one.
  let image: { url: string; alt: string } | undefined;
  const source = input.image_url;
  let drawn: Cover | null = null;
  if (!source) {
    const key = await imageKeyFor(db, site.id);
    if (key) {
      await e.status("Imagesmith", "working", "Drawing a picture for the piece");
      const result = await drawCover(
        key,
        {
          title: post.title,
          topic: item.topic,
          voice: (kit?.voice ?? null) as CoverBrief["voice"],
          colour: (kit?.colors ?? null) as CoverBrief["colour"],
          brand,
        },
        ctx.signal,
      );
      drawn = result.ok ? result.cover : null;
      await e.status(
        "Imagesmith",
        "idle",
        result.ok
          ? "Picture drawn"
          : `Publishing without a picture because ${result.reason}`,
        { payload: { phase: "done" } },
      );
    } else {
      await e.status("Imagesmith", "idle", "No picture key for this site, publishing without one", {
        payload: { phase: "done" },
      });
    }
  }
  if (source || drawn) {
    await e.status("Sprinter", "working", "Optimising the lead image");
    const img = source ? await optimiseImage(source, ctx.signal) : await optimiseBuffer(drawn!.png);
    const path = `${site.id}/blog/${post.slug}.webp`;
    await storage.put("assets", path, img.webp, "image/webp");
    image = {
      url: (await storage.signedUrl("assets", path, 60 * 60 * 24 * 365)) ?? source ?? "",
      alt: drawn?.alt ?? post.title,
    };
    await e.status(
      "Sprinter",
      "idle",
      `Image ready: ${Math.round(img.before / 1024)} KB down to ${Math.round(img.webp.length / 1024)} KB`,
      { payload: { phase: "done" } },
    );
  }

  // 5. Marker, then Judge on the copy.
  const jsonld = blogPostingSchema(post, url, brand, image?.url);
  await e.status("Marker", "idle", "BlogPosting schema added", { payload: { phase: "done" } });
  const banned = (kit?.banned_claims ?? []).filter(
    (c: string) => c && `${post.title} ${post.bodyHtml}`.toLowerCase().includes(c.toLowerCase()),
  );
  const checks = [
    { name: "No dashes", passed: !hasDashes(post.title + post.bodyHtml + post.description) },
    { name: "Brand guard", passed: banned.length === 0 },
    { name: "Title length", passed: post.title.length >= 10 && post.title.length <= 70 },
    { name: "Has a body", passed: post.bodyHtml.length > 80 },
  ];
  const passed = checks.every((c) => c.passed);
  await e.status(
    "Judge",
    passed ? "idle" : "error",
    passed
      ? "The post passed the copy checks"
      : `The post failed: ${checks
          .filter((c) => !c.passed)
          .map((c) => c.name)
          .join(", ")}`,
  );
  if (!passed) {
    await db.from("content_calendar").update({ status: "approved" }).eq("id", item.id);
    return { judge: checks };
  }

  // 6. Courier: draft row (publish flag off), then the approval gate (new content is Amber).
  const tier = effectiveTier("amber", site);
  const { data: fix } = await db
    .from("fixes")
    .insert({
      site_id: site.id,
      agent: "Scribe",
      tier,
      mode: "database",
      status: "drafting",
      kind: "db_rows",
      title_plain: `Publish "${post.title}"`,
      why_plain: `Answers "${item.target_query ?? item.topic}" for buyers and AI assistants.`,
      payload: { calendar_id: item.id, url },
    })
    .select("id")
    .single();
  fixId = fix!.id;
  const row = postRow(table, post, jsonld, image);
  await e.status("Courier", "working", "Saving the post as a draft in your database");
  const preview = await db2.connector.applyChange({
    siteId: site.id,
    issueId: "",
    agent: "Scribe",
    tier,
    titlePlain: post.title,
    whyPlain: "",
    evidence: { urls: [], verified: true },
    kind: "db_rows",
    payload: { table: table.table, insert: [row] },
  });
  const status = needsApproval(tier, site) ? "awaiting_approval" : "approved";
  await db
    .from("fixes")
    .update({
      status,
      payload: { calendar_id: item.id, url, draftRef: preview.draftRef },
      before_metrics: { paths: [new URL(url).pathname] },
      judge_report: { passed, checks },
    })
    .eq("id", fixId);
  await db.from("content_calendar").update({ status: "review" }).eq("id", item.id);
  if (status === "awaiting_approval") {
    await db.from("approvals").insert({ site_id: site.id, fix_id: fixId, channel: "dashboard" });
    await notifyApprovers(ctx, fixId!, `Publish "${post.title}"`, TIER_LABEL[tier]);
    await e.emit("Courier", "waiting_approval", `Draft saved, waiting for your approval: ${post.title}`, {
      state: "waiting_approval",
      payload: { fix_id: fixId },
    });
  } else {
    await db.rpc("request_job", {
      _site: site.id,
      _job_type: "publish",
      _input: { fix_id: fixId },
      _idempotency_key: `publish-${fixId}`,
    });
  }
  await e.status("Scribe", "idle", `Draft written: ${post.title}`, { payload: { phase: "done" } });
  return { fix_id: fixId, url, status };
}
