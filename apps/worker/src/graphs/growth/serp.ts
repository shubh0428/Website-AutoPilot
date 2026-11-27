// Brand mentions through the SERP data provider (DataForSEO organic results), for T12 and C08.
import type { Fetch } from "@autopilot/connectors";

export interface SerpMention {
  url: string;
  title: string | null;
}

interface SerpResponse {
  status_code?: number;
  tasks?: {
    status_code?: number;
    result?: { items?: { type?: string; url?: string; title?: string }[] }[];
  }[];
}

const SOCIAL_OR_OWN = /(^|\.)(facebook|instagram|linkedin|x|twitter|youtube|tiktok|pinterest)\.com$/i;

/** Pages that name the brand, excluding the client's own site and social profiles. */
export async function searchMentions(
  f: Fetch,
  creds: { login: string; password: string },
  input: { brand: string; domain: string; language: string; location?: string | null },
  signal?: AbortSignal,
): Promise<SerpMention[]> {
  const own = input.domain.replace(/^www\./, "").toLowerCase();
  const res = await f("https://api.dataforseo.com/v3/serp/google/organic/live/advanced", {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${creds.login}:${creds.password}`).toString("base64")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify([
      {
        keyword: `"${input.brand}" -site:${own}`,
        location_name: input.location ?? "United States",
        language_code: input.language || "en",
        depth: 50,
      },
    ]),
    signal,
  });
  if (!res.ok) throw new Error(`SERP search failed with status ${res.status}`);
  const j = (await res.json()) as SerpResponse;
  const out = new Map<string, SerpMention>();
  for (const item of j.tasks?.[0]?.result?.[0]?.items ?? []) {
    if (item.type !== "organic" || !item.url) continue;
    let host: string;
    try {
      host = new URL(item.url).hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      continue;
    }
    if (host === own || host.endsWith(`.${own}`) || SOCIAL_OR_OWN.test(host)) continue;
    if (!out.has(item.url)) out.set(item.url, { url: item.url, title: item.title?.trim() || null });
  }
  return [...out.values()];
}
