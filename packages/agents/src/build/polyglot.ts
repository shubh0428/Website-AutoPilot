// Polyglot (R010, C15): hreflang for the language versions a static site already has, html lang where it is
// missing, and the pure parts of translation sync (glossary, prompt, applying a translation to a page).
import type { Fact } from "@autopilot/core";
import { setHtmlDescription, setHtmlTitle } from "../fix/repo";
import { NeedsCodingAgentError } from "../fix/types";
import type { Fixer } from "../fix/types";
import { draftFor, esc, originOf, repoContext, urlPathForFile } from "./common";

/** ISO 639-1 codes we accept as language folders or file suffixes (so /js/ or /db/ never count). */
const LANGS =
  "ar bg cs da de el en es et fa fi fr he hi hr hu id it ja ko lt lv ms nb nl no pl pt ro ru sk sl sr sv th tr uk ur vi zh".split(
    " ",
  );
const LANG_RE = /^([a-z]{2})(?:-([a-z]{2}))?$/i;
const isLang = (s: string) => {
  const m = s.match(LANG_RE);
  return !!m && LANGS.includes(m[1]!.toLowerCase());
};

export interface LangPage {
  file: string;
  lang: string;
  /** URL path the file is served at. */
  path: string;
}

/**
 * Groups the static pages by the page they translate. Language versions are /<lang>/ folders
 * (de/about.html) or suffixed files (about.de.html); everything else is in the default language.
 */
export function detectLanguageVersions(
  files: string[],
  pub: string,
  defaultLang: string,
): { groups: Map<string, LangPage[]>; languages: string[] } {
  const groups = new Map<string, LangPage[]>();
  const add = (key: string, p: LangPage) =>
    groups.set(key, [...(groups.get(key) ?? []).filter((x) => x.lang !== p.lang), p]);
  for (const file of files) {
    if (!file.endsWith(".html") || (pub && !file.startsWith(pub))) continue;
    const rel = file.slice(pub.length);
    const folder = rel.match(/^([a-z]{2}(?:-[a-z]{2})?)\/(.+)$/i);
    const suffix = rel.match(/^(.+)\.([a-z]{2}(?:-[a-z]{2})?)\.html$/i);
    if (folder && isLang(folder[1]!))
      add(urlPathForFile(folder[2]!, ""), {
        file,
        lang: folder[1]!.toLowerCase(),
        path: urlPathForFile(file, pub),
      });
    else if (suffix && isLang(suffix[2]!))
      add(urlPathForFile(`${suffix[1]}.html`, ""), {
        file,
        lang: suffix[2]!.toLowerCase(),
        path: `/${rel.replace(/\.html$/, "")}`,
      });
    else
      add(urlPathForFile(file, pub), {
        file,
        lang: defaultLang.toLowerCase(),
        path: urlPathForFile(file, pub),
      });
  }
  const languages = [...new Set([...groups.values()].flat().map((p) => p.lang))].sort();
  return { groups, languages };
}

export function hreflangTags(group: LangPage[], origin: string, defaultLang: string): string {
  const sorted = [...group].sort((a, b) => a.lang.localeCompare(b.lang));
  const def = sorted.find((p) => p.lang === defaultLang.toLowerCase()) ?? sorted[0]!;
  return [
    ...sorted.map((p) => `<link rel="alternate" hreflang="${esc(p.lang)}" href="${esc(origin + p.path)}" />`),
    `<link rel="alternate" hreflang="x-default" href="${esc(origin + def.path)}" />`,
  ].join("\n");
}

/** Replaces the page's hreflang links with `tags` (or removes them when empty) and sets html lang when missing. */
export function setLanguageTags(html: string, lang: string, tags: string): string {
  let out = html.replace(/[ \t]*<link\b[^>]*\bhreflang=[^>]*>\n?/gi, "");
  if (tags) out = out.replace(/<\/head>/i, `${tags}\n</head>`);
  if (!/<html\b[^>]*\blang=/i.test(out)) out = out.replace(/<html\b/i, `<html lang="${esc(lang)}"`);
  return out;
}

export const polyglotHreflang: Fixer = async (i) => {
  const { files, kind, pub } = await repoContext(i);
  if (kind !== "static")
    throw new NeedsCodingAgentError("Language tags for this kind of site need the coding agent");
  const index = (await i.repo.read(`${pub}index.html`)) ?? "";
  const defaultLang = (
    index.match(/<html[^>]*\blang=["']([^"']+)["']/i)?.[1] ??
    i.site.language ??
    "en"
  ).toLowerCase();
  const { groups, languages } = detectLanguageVersions(files, pub, defaultLang);
  const origin = originOf(i.site.url);
  const edits: { path: string; content: string; primary: boolean }[] = [];
  let tagged = 0;
  let langSet = 0;
  for (const group of groups.values()) {
    const tags = group.length > 1 ? hreflangTags(group, origin, defaultLang) : "";
    for (const p of group) {
      const src = (await i.repo.read(p.file)) ?? "";
      if (group.length === 1 && !/hreflang=/i.test(src) && /<html\b[^>]*\blang=/i.test(src)) continue;
      const next = setLanguageTags(src, p.lang, tags);
      if (next === src) continue;
      if (tags) tagged++;
      if (!/<html\b[^>]*\blang=/i.test(src)) langSet++;
      edits.push({ path: p.file, content: next, primary: p.lang === defaultLang });
    }
  }
  if (!edits.length) {
    if (languages.length < 2)
      throw new NeedsCodingAgentError(
        "The site has no language versions yet; Polyglot needs translated pages (and an AI key) before it can link them",
      );
    return null;
  }
  // Pages in the default language first, so the Judge's visual check starts on a page production already has.
  edits.sort(
    (a, b) =>
      Number(b.primary) - Number(a.primary) ||
      Number(b.path === `${pub}index.html`) - Number(a.path === `${pub}index.html`),
  );
  return draftFor(
    i,
    "Polyglot",
    tagged
      ? `Link the ${languages.length} language versions of your pages with hreflang tags`
      : "Say which language each page is written in",
    `${tagged ? `Search engines did not know which pages are translations of each other, so they could show the wrong language. ${tagged} pages now list every language version (${languages.join(", ")}) plus a default. ` : ""}${langSet ? `${langSet} pages did not say which language they are written in; they now do.` : ""}`.trim(),
    edits.map(({ path, content }) => ({ path, content })),
  );
};

// ---------------------------------------------------------------------------
// Translation sync (C15), pure parts
// ---------------------------------------------------------------------------

/** Terms that are never translated: the brand name and its confirmed alternate names. */
export function glossaryFrom(facts: Fact[]): string[] {
  const out: string[] = [];
  for (const f of facts) {
    if (!f.confirmed || !/^(brand_name|alternate_names?|alt_names?|brand_alternate_names?)$/.test(f.key))
      continue;
    for (const v of Array.isArray(f.value) ? f.value : [f.value])
      if (typeof v === "string" && v.trim()) out.push(v.trim());
  }
  return [...new Set(out)];
}

/** `wrap` marks the page content as untrusted data (the worker passes its `untrusted()` helper). */
export function translationRequest(
  o: { lang: string; glossary: string[]; title: string; description: string; mainHtml: string },
  wrap: (label: string, text: string) => string = (_l, t) => t,
) {
  return {
    system:
      "You translate website pages for a small business. Translate only the human readable text; keep every HTML tag, attribute, link and number exactly as it is. Never translate the glossary terms: copy them exactly. Never add or remove facts, claims or sentences. No em dashes or en dashes. Reply with exactly: TITLE: ... on one line, DESCRIPTION: ... on one line, then HTML: followed by the translated HTML on the next lines.",
    prompt: `Target language: ${o.lang}\nGlossary (never translate): ${o.glossary.join("; ") || "none"}\nSource page:\n${wrap("source page", `TITLE: ${o.title}\nDESCRIPTION: ${o.description}\nHTML:\n${o.mainHtml}`)}`,
  };
}

export function parseTranslation(
  text: string,
): { title: string; description: string; mainHtml: string } | null {
  const title = text.match(/^TITLE:\s*(.+)$/m)?.[1]?.trim();
  const description = text.match(/^DESCRIPTION:\s*(.+)$/m)?.[1]?.trim();
  const html = text.match(/^HTML:\s*\n?([\s\S]+)$/m)?.[1]?.trim();
  if (!title || !description || !html || !/<[a-z][\s\S]*>/i.test(html)) return null;
  return { title, description, mainHtml: html };
}

/** Every glossary term that appears in the source must appear unchanged in the translation. */
export function keepsGlossary(source: string, translated: string, glossary: string[]): string[] {
  return glossary.filter((g) => source.includes(g) && !translated.includes(g));
}

export const mainInner = (html: string) =>
  html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ??
  html.match(/<body[^>]*>([\s\S]*?)<\/body>/i)?.[1] ??
  "";

/** Puts a translation into the target page, keeping its shell, links and language tags. */
export function applyTranslation(
  target: string,
  t: { title: string; description: string; mainHtml: string },
  lang: string,
): string {
  let out = setHtmlDescription(setHtmlTitle(target, t.title), t.description);
  if (/<main[^>]*>[\s\S]*?<\/main>/i.test(out))
    out = out.replace(
      /(<main[^>]*>)[\s\S]*?(<\/main>)/i,
      (_m, a: string, b: string) => `${a}\n${t.mainHtml}\n${b}`,
    );
  else
    out = out.replace(
      /(<body[^>]*>)[\s\S]*?(<\/body>)/i,
      (_m, a: string, b: string) => `${a}\n${t.mainHtml}\n${b}`,
    );
  if (/<html\b[^>]*\blang=/i.test(out))
    return out.replace(/(<html\b[^>]*?\blang=)["'][^"']*["']/i, `$1"${esc(lang)}"`);
  return out.replace(/<html\b/i, `<html lang="${esc(lang)}"`);
}
