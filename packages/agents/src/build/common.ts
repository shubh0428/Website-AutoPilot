// Shared helpers for the P7 builder agents (Architect, Renderer, Polyglot, Cartographer links, outbound links).
// Pure: everything reads the repo through FixInput and returns file edits.
import type { AgentName, Fact, Tier } from "@autopilot/core";
import { stripDashes } from "@autopilot/core";
import { RULE_META_BY_ID, extractPage, isPrivatePath, visibleText } from "@autopilot/rules";
import { projectKind, publicDir, type ProjectKind } from "../fix/repo";
import type { FileEdit, FixDraft, FixInput, RepoReader } from "../fix/types";

export const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const slugify = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

/** A confirmed fact as text (unconfirmed facts are never used to write pages). */
export function confirmedFact(facts: Fact[], key: string): string | undefined {
  const f = facts.find((x) => x.key === key && x.confirmed);
  if (f === undefined || f.value === null || f.value === undefined) return undefined;
  return typeof f.value === "string" ? f.value : typeof f.value === "number" ? String(f.value) : undefined;
}

export const brandOf = (i: Pick<FixInput, "facts" | "site">) =>
  confirmedFact(i.facts, "brand_name") ?? i.site.name.replace(/^www\./, "");

export const originOf = (siteUrl: string) =>
  siteUrl.replace(/\/+$/, "").replace(/^(https?:\/\/[^/]+).*$/, "$1");

export function pathOf(url: string | null | undefined): string {
  try {
    return new URL(url ?? "/", "https://placeholder.invalid").pathname;
  } catch {
    return "/";
  }
}

export function draftFor(
  i: FixInput,
  agent: AgentName,
  title: string,
  why: string,
  files: FileEdit[],
  tier?: Tier,
): FixDraft {
  const id = i.issue.ruleId;
  return {
    agent,
    ruleId: id,
    ruleName: RULE_META_BY_ID[id]?.name ?? id,
    tier: tier ?? RULE_META_BY_ID[id]?.defaultTier ?? "amber",
    titlePlain: stripDashes(title),
    whyPlain: stripDashes(why),
    files,
  };
}

export async function repoContext(i: FixInput): Promise<{ files: string[]; kind: ProjectKind; pub: string }> {
  const files = await i.repo.list();
  const kind = projectKind(files);
  return { files, kind, pub: publicDir(kind, files) };
}

/** URL path a static HTML file is served at ("about.html" to "/about", "de/index.html" to "/de"). */
export function urlPathForFile(file: string, pub: string): string {
  const rel = pub && file.startsWith(pub) ? file.slice(pub.length) : file;
  if (rel === "index.html") return "/";
  if (rel.endsWith("/index.html")) return `/${rel.slice(0, -"/index.html".length)}`;
  return `/${rel.replace(/\.html$/, "")}`;
}

export interface RepoPage {
  file: string;
  path: string;
  html: string;
  title: string | null;
  h1: string | null;
  text: string;
  /** Internal link targets as URL paths, without trailing slash. */
  links: string[];
}

/** Every public static HTML page in the repo, parsed once. Private paths and 404 pages are skipped. */
export async function staticPages(repo: RepoReader, files: string[], pub: string): Promise<RepoPage[]> {
  const origin = "https://repo.invalid";
  const out: RepoPage[] = [];
  for (const file of files) {
    if (!file.endsWith(".html") || (pub && !file.startsWith(pub))) continue;
    const path = urlPathForFile(file, pub);
    if (isPrivatePath(path) || /(^|\/)404\.html$/.test(file)) continue;
    const html = (await repo.read(file)) ?? "";
    const cap = extractPage({ html, url: origin + path, ua: "human", mode: "raw" });
    out.push({
      file,
      path,
      html,
      title: cap.title,
      h1: cap.h1[0] ?? null,
      text: cap.visibleText,
      links: cap.links
        .filter((l) => l.internal)
        .map((l) => (new URL(l.href).pathname.replace(/\/+$/, "") || "/").replace(/\.html$/, "")),
    });
  }
  return out;
}

/** Visible text of the main content (falls back to the body), for similarity checks. */
export function mainText(html: string): string {
  const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  return visibleText(main !== undefined ? `<body>${main}</body>` : html);
}

/** Word 5-shingles of a text. */
export function shingles(text: string, size = 5): Set<string> {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const out = new Set<string>();
  if (words.length < size) {
    if (words.length) out.add(words.join(" "));
    return out;
  }
  for (let k = 0; k + size <= words.length; k++) out.add(words.slice(k, k + size).join(" "));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const s of a) if (b.has(s)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Inserts HTML just before </main>, else before </body>. */
export function insertBeforeMainEnd(html: string, block: string): string {
  if (/<\/main>/i.test(html)) return html.replace(/<\/main>/i, `${block}\n</main>`);
  return html.replace(/<\/body>/i, `${block}\n</body>`);
}
