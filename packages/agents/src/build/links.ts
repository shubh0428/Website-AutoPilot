// Cartographer, C03 and R008: links from strong pages to orphan or weak pages. For each weak page, the two
// strong pages whose titles and H1s share the most words each get one contextual link in a "Related"
// paragraph. Private paths are never linked or edited.
import { isPrivatePath } from "@autopilot/rules";
import { NeedsCodingAgentError } from "../fix/types";
import type { Fixer } from "../fix/types";
import {
  brandOf,
  draftFor,
  esc,
  insertBeforeMainEnd,
  originOf,
  pathOf,
  repoContext,
  staticPages,
  type RepoPage,
} from "./common";

const STOP: Record<string, true> = Object.fromEntries(
  "the and for with from your our you are this that page home about how what why who when where into more www com"
    .split(" ")
    .map((w) => [w, true]),
);

export function keywords(...texts: (string | null | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts)
    for (const w of (t ?? "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
      if (w.length >= 3 && !STOP[w]) out.add(w);
  return out;
}

const overlap = (a: Set<string>, b: Set<string>) => {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / Math.max(1, a.size + b.size - n);
};

/** Distinct other pages linking to each page path. */
export function inboundCounts(pages: RepoPage[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of pages)
    for (const to of new Set(p.links)) if (to !== p.path) counts.set(to, (counts.get(to) ?? 0) + 1);
  return counts;
}

/** The strong pages that should link to `weak`, most similar first. */
export function pickLinkSources(weak: RepoPage, pages: RepoPage[], brand: string, count = 2): RepoPage[] {
  const inbound = inboundCounts(pages);
  const brandWords = keywords(brand);
  const kw = (p: RepoPage) => new Set([...keywords(p.title, p.h1)].filter((w) => !brandWords.has(w)));
  const target = kw(weak);
  return pages
    .filter(
      (p) =>
        p.path !== weak.path &&
        (p.path === "/" || (inbound.get(p.path) ?? 0) >= 2) &&
        !p.links.includes(weak.path),
    )
    .map((p) => ({ p, s: overlap(target, kw(p)), n: inbound.get(p.path) ?? 0 }))
    .sort((a, b) => b.s - a.s || b.n - a.n || a.p.path.localeCompare(b.p.path))
    .slice(0, count)
    .map((x) => x.p);
}

/** Adds one link to the page's Related paragraph, creating the paragraph when it is not there. */
export function addRelatedLink(html: string, href: string, text: string): string {
  const anchor = `<a href="${esc(href)}">${esc(text)}</a>`;
  const existing = /(<p data-autopilot="related">[\s\S]*?)(<\/p>)/i;
  if (existing.test(html)) return html.replace(existing, (_m, a: string, b: string) => `${a}, ${anchor}${b}`);
  return insertBeforeMainEnd(html, `      <p data-autopilot="related">Related: ${anchor}</p>`);
}

export const cartographerLinks: Fixer = async (i) => {
  const { files, kind, pub } = await repoContext(i);
  if (kind !== "static")
    throw new NeedsCodingAgentError("Internal links for this kind of site need the coding agent");
  const pages = await staticPages(i.repo, files, pub);
  const host = new URL(originOf(i.site.url)).host;
  const targets = [i.issue.pageUrl, ...i.issue.evidence.urls]
    .filter((u): u is string => !!u)
    .filter((u) => {
      try {
        return new URL(u, i.site.url).host === host;
      } catch {
        return false;
      }
    })
    .map((u) => pathOf(u).replace(/\/+$/, "") || "/")
    .filter((p, n, all) => all.indexOf(p) === n && !isPrivatePath(p));
  const edited = new Map<string, string>();
  const added: string[] = [];
  for (const path of targets) {
    const weak = pages.find((p) => p.path === path);
    if (!weak) continue;
    const text = (weak.h1 ?? weak.title ?? path).replace(/\s*[|]\s*.*$/, "").trim();
    for (const src of pickLinkSources(weak, pages, brandOf(i))) {
      const html = edited.get(src.file) ?? src.html;
      edited.set(src.file, addRelatedLink(html, weak.path, text));
      src.links.push(weak.path);
      added.push(`${src.path} to ${weak.path}`);
    }
  }
  if (!edited.size) return null;
  return draftFor(
    i,
    "Cartographer",
    `Link to ${targets.length === 1 ? targets[0] : `${targets.length} hard to find pages`} from related pages`,
    `Pages that few others link to are rarely found by visitors or search engines. Cartographer added ${added.length} contextual link${added.length > 1 ? "s" : ""} from strong, related pages: ${added.join("; ")}.`,
    [...edited].map(([path, content]) => ({ path, content })),
  );
};
