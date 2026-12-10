// Imagesmith: draws the lead picture for a piece of writing, in the client's own look.
//
// The picture is made from what the piece is about and from the brand kit the client already has.
// Nothing here knows or cares what trade the client is in: the subject comes from the topic, the
// mood comes from their recorded tone of voice, and the colour comes from their palette. A rule that
// said "if interiors then photograph a room" would be a rule we would have to write again for every
// client we ever sign.

import type { SupabaseClient } from "@supabase/supabase-js";

const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL ?? "gemini-2.5-flash-image";
const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

/** What the picture has to sit beside, so it belongs to the piece rather than decorating it. */
export interface CoverBrief {
  /** The headline of the piece. */
  title: string;
  /** What the piece sets out to answer. */
  topic: string;
  /** The client's recorded tone, straight from their brand kit. */
  voice: { tone?: string; audience?: string; avoid?: string } | null;
  /** The client's own colour, by name and by value. */
  colour: { name?: string; primary?: string } | null;
  /** The client's trading name, used to keep the picture in their world and never printed on it. */
  brand: string;
}

export interface Cover {
  png: Buffer;
  /** What the picture shows, for people who cannot see it. */
  alt: string;
  model: string;
}

/**
 * Either a picture, or why there is not one, in words the site owner can act on.
 *
 * The reason matters as much as the picture. A key that has run out of quota and a model that
 * declined to draw look identical from the outside, and only one of them is fixed by the owner
 * going to their account, so collapsing both into "no picture" wastes their time.
 */
export type CoverResult = { ok: true; cover: Cover } | { ok: false; reason: string };

/**
 * The client's own picture key, or null when they have not given us one.
 *
 * Read fresh each time rather than held: a client who removes their key expects that to take effect,
 * and a key cached in a long lived worker would keep spending their quota after they revoked it.
 */
export async function imageKeyFor(db: SupabaseClient, siteId: string): Promise<string | null> {
  const { data: conn } = await db
    .from("connections")
    .select("vault_secret_id")
    .eq("site_id", siteId)
    .eq("type", "image_gen")
    .maybeSingle();
  const vaultId = conn?.vault_secret_id as string | null | undefined;
  if (!vaultId) return null;
  const { data: secret } = await db.rpc("read_secret", { _id: vaultId });
  return typeof secret === "string" && secret.length > 8 ? secret : null;
}

/**
 * The instruction given to the picture model.
 *
 * Written against the failures that actually happen. Models spell badly, so no words are asked for:
 * a headline rendered with a letter missing is worse than no headline. Models reach for stock poses
 * and jokes, so both are ruled out: a client who charges a premium is undercut by a picture that
 * looks like a meme or like it came free with a template.
 */
export function coverPrompt(brief: CoverBrief): string {
  const tone = brief.voice?.tone?.trim();
  const audience = brief.voice?.audience?.trim();
  const avoid = brief.voice?.avoid?.trim();
  const colour = [brief.colour?.name, brief.colour?.primary].filter(Boolean).join(", ");
  return [
    "Photograph the subject of this article for the top of the article itself.",
    "",
    `Article: ${brief.title}`,
    `It answers: ${brief.topic}`,
    `Published by: ${brief.brand}`,
    tone ? `The writing reads as: ${tone}` : "",
    audience ? `Written for: ${audience}` : "",
    colour ? `Their colour, to appear somewhere in the frame rather than over everything: ${colour}` : "",
    avoid ? `They never want to come across as: ${avoid}` : "",
    "",
    "Make it a real photograph of the subject, the kind a good magazine would run: natural light,",
    "one clear subject, shallow depth of field, plenty of quiet space, composed to be cropped wide.",
    "",
    "Do not put any words, letters, numbers, captions, logos or watermarks anywhere in the picture.",
    "Do not make a collage, a diagram, a chart, an illustration, a cartoon or a joke.",
    "Do not use stock photography poses, people looking at the camera, or a thumbs up.",
    "Nothing in the frame should look staged for a brochure.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Draws the picture, or says why it could not.
 *
 * Not getting a picture is a normal answer, not a failure: a piece of writing without a lead picture
 * is still worth publishing, and holding the writing back because a picture did not arrive would be
 * the wrong trade.
 */
export async function drawCover(
  key: string,
  brief: CoverBrief,
  signal?: AbortSignal,
): Promise<CoverResult> {
  const res = await fetch(`${ENDPOINT}/${IMAGE_MODEL}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: coverPrompt(brief) }] }] }),
    signal: signal ?? AbortSignal.timeout(120_000),
  });
  if (!res.ok) return { ok: false, reason: await refusal(res) };
  const json = (await res.json()) as {
    candidates?: {
      content?: { parts?: { inlineData?: { data?: string }; inline_data?: { data?: string } }[] };
    }[];
  };
  const parts = json.candidates?.[0]?.content?.parts ?? [];
  const data = parts.map((p) => p.inlineData?.data ?? p.inline_data?.data).find(Boolean);
  if (!data) return { ok: false, reason: "the picture service answered without a picture" };
  return {
    ok: true,
    cover: {
      png: Buffer.from(data, "base64"),
      alt: `A photograph for the article ${brief.title}`,
      model: IMAGE_MODEL,
    },
  };
}

/** Turns the picture service's refusal into something the site owner can act on. */
async function refusal(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  const message = (() => {
    try {
      return (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? "";
    } catch {
      return "";
    }
  })();
  if (res.status === 429)
    return "your picture key has used up its allowance for now, so add billing to it or wait for the allowance to reset";
  if (res.status === 401 || res.status === 403)
    return "your picture key was refused, so it may have been revoked or restricted";
  if (res.status === 400 && /api key/i.test(message)) return "your picture key was not accepted";
  return `the picture service answered ${res.status}`;
}
