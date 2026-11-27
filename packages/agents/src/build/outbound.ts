// Gatekeeper, C12 outbound link repair: dead links to other websites are checked again, then pointed at the
// Wayback Machine copy when one exists, or turned into plain text (the words stay, the dead link goes).
import type { Fixer, FixInput } from "../fix/types";
import { draftFor, originOf } from "./common";

let outboundFetch: typeof fetch = (...args) => fetch(...args);

/** Test seam: every outbound check and Wayback lookup goes through this fetch. Pass null to restore. */
export function setOutboundFetch(f: typeof fetch | null) {
  outboundFetch = f ?? ((...args) => fetch(...args));
}

const SOURCE_RE = /\.(html?|md|mdx|tsx|jsx|astro|vue|svelte)$/i;

export function isExternal(url: string, siteUrl: string): boolean {
  try {
    const u = new URL(url);
    const site = new URL(originOf(siteUrl));
    return (
      /^https?:$/.test(u.protocol) && u.hostname.replace(/^www\./, "") !== site.hostname.replace(/^www\./, "")
    );
  } catch {
    return false;
  }
}

/** A fresh check: 4xx, 5xx or no answer means dead. HEAD first, GET when the server refuses HEAD. */
export async function isDeadLink(url: string): Promise<boolean> {
  const attempt = async (method: string) => {
    const res = await outboundFetch(url, {
      method,
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
      headers: { "user-agent": "AutopilotCoreBot/1.0 (+link check)" },
    });
    return res.status;
  };
  try {
    let status = await attempt("HEAD");
    if (status === 405 || status === 501) status = await attempt("GET");
    return status >= 400;
  } catch {
    return true;
  }
}

/** The closest archived copy that answered 2xx, from the Wayback Machine availability API. */
export async function waybackSnapshot(url: string): Promise<string | null> {
  try {
    const res = await outboundFetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      archived_snapshots?: { closest?: { available?: boolean; url?: string; status?: string } };
    };
    const c = body.archived_snapshots?.closest;
    if (!c?.available || !c.url || !/^2/.test(c.status ?? "200")) return null;
    return c.url.replace(/^http:\/\//, "https://");
  } catch {
    return null;
  }
}

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Points links to `dead` at `replacement`, or unwraps them to their text when there is no replacement. */
export function replaceDeadLink(
  source: string,
  dead: string,
  replacement: string | null,
): { text: string; count: number } {
  const variants = [...new Set([dead, dead.replace(/\/$/, ""), dead.replace(/&/g, "&amp;")])]
    .filter(Boolean)
    .map(escRe)
    .join("|");
  let count = 0;
  const html = new RegExp(
    `<a\\b([^>]*?)\\bhref=(["'])(?:${variants})\\/?\\2([^>]*)>([\\s\\S]*?)<\\/a>`,
    "gi",
  );
  let text = source.replace(html, (_m, pre: string, q: string, post: string, inner: string) => {
    count++;
    return replacement ? `<a${pre}href=${q}${replacement}${q}${post}>${inner}</a>` : inner;
  });
  const md = new RegExp(`\\[([^\\]]+)\\]\\((?:${variants})\\/?\\)`, "g");
  text = text.replace(md, (_m, label: string) => {
    count++;
    return replacement ? `[${label}](${replacement})` : label;
  });
  return { text, count };
}

export const gatekeeperOutbound: Fixer = async (i) => {
  const dead = [
    ...new Set(
      [i.issue.pageUrl, ...i.issue.evidence.urls].filter(
        (u): u is string => !!u && isExternal(u, i.site.url),
      ),
    ),
  ];
  const confirmed: { url: string; replacement: string | null }[] = [];
  for (const url of dead)
    if (await isDeadLink(url)) confirmed.push({ url, replacement: await waybackSnapshot(url) });
  if (!confirmed.length) return null;
  const files = (await i.repo.list()).filter((f) => SOURCE_RE.test(f) && !/(^|\/)node_modules\//.test(f));
  const edits: { path: string; content: string }[] = [];
  const done = new Map<string, number>();
  for (const file of files) {
    const src = (await i.repo.read(file)) ?? "";
    let next = src;
    for (const c of confirmed) {
      if (!next.includes(c.url.replace(/\/$/, ""))) continue;
      const r = replaceDeadLink(next, c.url, c.replacement);
      next = r.text;
      done.set(c.url, (done.get(c.url) ?? 0) + r.count);
    }
    if (next !== src) edits.push({ path: file, content: next });
  }
  if (!edits.length) return null;
  const archived = confirmed.filter((c) => c.replacement && done.get(c.url)).length;
  const removed = confirmed.filter((c) => !c.replacement && done.get(c.url)).length;
  return draftFor(
    i,
    "Gatekeeper",
    `Repair ${confirmed.length === 1 ? "a dead link" : `${confirmed.length} dead links`} to other websites`,
    [
      "Links to pages that no longer exist frustrate visitors and look neglected to search engines.",
      archived
        ? `${archived} now point${archived === 1 ? "s" : ""} to the archived copy in the Wayback Machine.`
        : "",
      removed ? `${removed} had no archived copy, so the link was removed and its words kept.` : "",
    ]
      .filter(Boolean)
      .join(" "),
    edits,
    "green",
  );
};

/** R003 dispatch: issues whose evidence points only at other websites go to outbound link repair. */
export function withExternalLinks(internal: Fixer): Fixer {
  return (i: FixInput) => {
    const urls = i.issue.evidence.urls;
    return urls.length > 0 && urls.every((u) => isExternal(u, i.site.url))
      ? gatekeeperOutbound(i)
      : internal(i);
  };
}
