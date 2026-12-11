// P3 Fix agents: Gatekeeper, Marker, Cartographer, Scribe, Lantern, Sprinter.
import type { Fact } from "@autopilot/core";
import { cardMessage, stripDashes } from "@autopilot/core";
import { RULE_META_BY_ID } from "@autopilot/rules";
import {
  addImageAlts,
  addLazyLoading,
  ensureSingleH1,
  fileForPath,
  insertJsonLd,
  insertNextJsonLd,
  layoutFile,
  projectKind,
  publicDir,
  setHtmlDescription,
  setHtmlTitle,
  setNextMetadata,
  type ProjectKind,
} from "./repo";
import type { FileEdit, FixDraft, FixInput, Fixer } from "./types";
import { NeedsCodingAgentError } from "./types";
import { architectLegal } from "../build/legal";
import { cartographerLinks } from "../build/links";
import { gatekeeperOutbound, withExternalLinks } from "../build/outbound";
import { polyglotHreflang } from "../build/polyglot";
import { rendererPrerender } from "../build/renderer";
import { sprinterResize } from "./oversized";
import {
  architectEntityPages,
  gatekeeperRedirectChains,
  lanternContrast,
  lanternPopup,
  ledgerNap,
  markerSchemaValid,
  scribeFactBlock,
} from "./missing";

const ruleName = (id: string) => RULE_META_BY_ID[id]?.name ?? id;
const tierOf = (id: string) => RULE_META_BY_ID[id]?.defaultTier ?? "amber";
const fact = (facts: Fact[], key: string): string | undefined => {
  const f = facts.find((x) => x.key === key && x.confirmed) ?? facts.find((x) => x.key === key);
  return f === undefined || f.value === null ? undefined : String(f.value);
};
const brand = (i: FixInput) => fact(i.facts, "brand_name") ?? i.site.name.replace(/^www\./, "");
const pathOf = (url: string | null | undefined) => {
  try {
    return new URL(url ?? "/", "https://placeholder.invalid").pathname;
  } catch {
    return "/";
  }
};

function draft(
  i: FixInput,
  agent: FixDraft["agent"],
  title: string,
  why: string,
  files: FileEdit[],
): FixDraft {
  return {
    agent,
    ruleId: i.issue.ruleId,
    ruleName: ruleName(i.issue.ruleId),
    tier: tierOf(i.issue.ruleId),
    titlePlain: stripDashes(title),
    whyPlain: stripDashes(why),
    files,
  };
}

async function ctx(i: FixInput): Promise<{ files: string[]; kind: ProjectKind; pub: string }> {
  const files = await i.repo.list();
  const kind = projectKind(files);
  return { files, kind, pub: publicDir(kind, files) };
}

// ---------------------------------------------------------------------------
// Gatekeeper
// ---------------------------------------------------------------------------

const AI_BOTS = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "GPTBot",
  "Claude-SearchBot",
  "Claude-User",
  "ClaudeBot",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
];

/** Default robots.txt from spec section 13, keeping private paths disallowed. */
export function robotsTxt(domain: string, privatePaths: string[] = []): string {
  const disallow = Array.from(new Set(["/admin/", ...privatePaths])).map((p) => `Disallow: ${p}`);
  return [
    "User-agent: *",
    "Allow: /",
    ...disallow,
    "",
    ...AI_BOTS.flatMap((b) => [`User-agent: ${b}`, "Allow: /"]),
    "",
    `Sitemap: https://${domain}/sitemap.xml`,
    "",
  ].join("\n");
}

export const gatekeeperRobots: Fixer = async (i) => {
  const { pub } = await ctx(i);
  const current = (await i.repo.read(`${pub}robots.txt`)) ?? "";
  const keepPrivate = [...current.matchAll(/^Disallow:\s*(\/\S+)/gim)]
    .map((m) => m[1]!)
    .filter((p) => /admin|login|dashboard|api|account|private/i.test(p));
  return draft(
    i,
    "Gatekeeper",
    "Let Google and AI assistants read the public site",
    "The robots.txt file blocked or did not name the crawlers that ChatGPT, Claude, Perplexity and Google use. The new file welcomes them on public pages and keeps private paths closed.",
    [{ path: `${pub}robots.txt`, content: robotsTxt(i.site.domain, keepPrivate) }],
  );
};

export const gatekeeperSoft404: Fixer = async (i) => {
  const { files, kind, pub } = await ctx(i);
  const name = brand(i);
  if (kind === "next-app") {
    const base = files.some((f) => f.startsWith("src/app/")) ? "src/app" : "app";
    if (files.includes(`${base}/not-found.tsx`))
      throw new NeedsCodingAgentError("A not found page exists but still answers 200");
    return draft(
      i,
      "Gatekeeper",
      "Answer missing pages with a real 404",
      "Pages that do not exist answered 200 OK, so Google indexed empty pages. Next.js serves this page with a 404 status.",
      [
        {
          path: `${base}/not-found.tsx`,
          content: `import Link from "next/link";\n\nexport default function NotFound() {\n  return (\n    <main>\n      <h1>Page not found</h1>\n      <p>This page does not exist. <Link href="/">Go to the ${name} home page</Link>.</p>\n    </main>\n  );\n}\n`,
        },
      ],
    );
  }
  if (kind === "static") {
    const root = pub === "" ? "" : pub;
    return draft(
      i,
      "Gatekeeper",
      "Answer missing pages with a real 404",
      "Pages that do not exist answered 200 OK, so Google indexed empty pages. The host serves 404.html with a 404 status.",
      [
        {
          path: `${root}404.html`,
          content: `<!doctype html><html lang="${i.site.language}"><head><meta charset="utf-8"><title>Page not found | ${name}</title><meta name="robots" content="noindex"></head><body><main><h1>Page not found</h1><p>This page does not exist. <a href="/">Go to the ${name} home page</a>.</p></main></body></html>\n`,
        },
      ],
    );
  }
  throw new NeedsCodingAgentError("Unknown framework: a 404 handler needs the coding agent");
};

/** Closest live page for a dead URL: longest shared path prefix, else the home page. */
export function closestLivePage(dead: string, live: string[]): string {
  const segs = pathOf(dead).split("/").filter(Boolean);
  let best = "/";
  let bestScore = 0;
  for (const l of live) {
    const ls = pathOf(l).split("/").filter(Boolean);
    let s = 0;
    while (s < segs.length && s < ls.length && segs[s] === ls[s]) s++;
    if (s > bestScore) {
      best = pathOf(l);
      bestScore = s;
    }
  }
  return best;
}

export const gatekeeperRedirects: Fixer = async (i) => {
  // The dead page is the issue's page; evidence URLs also list the pages that LINK to it, which stay live.
  const target = i.issue.pageUrl ?? i.issue.evidence.urls[0];
  const dead = (target ? [pathOf(target)] : []).filter((p) => p !== "/");
  if (!dead.length) return null;
  const live = i.pages.filter((p) => p.status === 200 && !p.private).map((p) => p.url);
  const vercelJson = (await i.repo.read("vercel.json")) ?? "{}";
  let config: { redirects?: { source: string; destination: string; permanent: boolean }[] } & Record<
    string,
    unknown
  >;
  try {
    config = JSON.parse(vercelJson);
  } catch {
    throw new NeedsCodingAgentError("vercel.json is not valid JSON");
  }
  const redirects = config.redirects ?? [];
  for (const d of dead) {
    if (redirects.some((r) => r.source === d)) continue;
    redirects.push({ source: d, destination: closestLivePage(d, live), permanent: true });
  }
  return draft(
    i,
    "Gatekeeper",
    `Send ${dead.length} dead link${dead.length === 1 ? "" : "s"} to the closest live page`,
    "Visitors and Google followed links to pages that no longer exist. Each dead address now redirects (301) to the closest live page, so the link value is kept.",
    [{ path: "vercel.json", content: `${JSON.stringify({ ...config, redirects }, null, 2)}\n` }],
  );
};

// ---------------------------------------------------------------------------
// Cartographer
// ---------------------------------------------------------------------------

export function sitemapXml(pages: FixInput["pages"], today = new Date().toISOString().slice(0, 10)): string {
  const urls = pages.filter((p) => p.status === 200 && !p.private).map((p) => p.url);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Array.from(
    new Set(urls),
  )
    .sort()
    .map((u) => `  <url><loc>${u.replace(/&/g, "&amp;")}</loc><lastmod>${today}</lastmod></url>`)
    .join("\n")}\n</urlset>\n`;
}

export const cartographerSitemap: Fixer = async (i) => {
  const { pub, kind, files } = await ctx(i);
  if (kind === "next-app" && files.some((f) => /^(src\/)?app\/sitemap\.(ts|js)$/.test(f))) {
    throw new NeedsCodingAgentError(
      "The site builds its sitemap in code; the coding agent must edit app/sitemap.ts",
    );
  }
  return draft(
    i,
    "Cartographer",
    "Publish a complete sitemap with dates and no private pages",
    "The sitemap missed public pages, had no last changed dates or listed private addresses. The new sitemap lists every public page the crawl found, with today's date.",
    [{ path: `${pub}sitemap.xml`, content: sitemapXml(i.pages) }],
  );
};

export function llmsTxt(i: FixInput): string {
  const name = brand(i);
  const keys: [string, string][] = [
    ["office_address", "Office"],
    ["phone", "Phone"],
    ["email", "Email"],
    ["licence", "Licence"],
    ["founded", "Founded"],
    ["team_size", "Team size"],
    ["rating_google", "Google rating"],
    ["awards", "Recognition"],
  ];
  const facts = keys.map(([k, label]) => [label, fact(i.facts, k)] as const).filter(([, v]) => v);
  const summary =
    fact(i.facts, "summary") ?? i.pages.find((p) => pathOf(p.url) === "/")?.description ?? `${name} website.`;
  const pages = i.pages.filter((p) => p.status === 200 && !p.private).slice(0, 40);
  return [
    `# ${name}`,
    "",
    `> ${stripDashes(summary)}`,
    "",
    ...(facts.length ? ["## Key facts", ...facts.map(([l, v]) => `- ${l}: ${v}`), ""] : []),
    "## Pages",
    ...pages.map(
      (p) =>
        `- [${(p.h1 ?? p.title ?? pathOf(p.url)).trim()}](${p.url})${p.description ? `: ${cardMessage(p.description, 110)}` : ""}`,
    ),
    "",
  ].join("\n");
}

export const cartographerLlms: Fixer = async (i) => {
  const { pub } = await ctx(i);
  return draft(
    i,
    "Cartographer",
    "Give AI assistants a map of the site in llms.txt",
    "AI tools look for llms.txt to understand a business quickly. The new file has a short summary, confirmed key facts and links to the public pages, and lists no private addresses.",
    [{ path: `${pub}llms.txt`, content: llmsTxt(i) }],
  );
};

// ---------------------------------------------------------------------------
// Marker
// ---------------------------------------------------------------------------

export function organizationSchema(i: FixInput): Record<string, unknown> {
  const url = `https://${i.site.domain}/`;
  const local = fact(i.facts, "office_address") || fact(i.facts, "phone");
  const data: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": local ? ["Organization", "LocalBusiness"] : "Organization",
    "@id": `${url}#organization`,
    name: brand(i),
    url,
  };
  const set = (k: string, v: string | undefined) => {
    if (v) data[k] = v;
  };
  set("telephone", fact(i.facts, "phone"));
  set("email", fact(i.facts, "email"));
  set("foundingDate", fact(i.facts, "founded"));
  set("logo", fact(i.facts, "logo_url"));
  const street = fact(i.facts, "office_address");
  if (street)
    data.address = {
      "@type": "PostalAddress",
      streetAddress: street,
      addressLocality: fact(i.facts, "city"),
      addressCountry: fact(i.facts, "country"),
    };
  const same = i.facts.filter((f) => f.key.startsWith("profile_") && f.value).map((f) => String(f.value));
  if (same.length) data.sameAs = same;
  return data;
}

export const markerSchema: Fixer = async (i) => {
  const { files, kind } = await ctx(i);
  const layout = layoutFile(kind, files);
  if (!layout) throw new NeedsCodingAgentError("No root layout or home page file found for structured data");
  const src = (await i.repo.read(layout)) ?? "";
  const data = organizationSchema(i);
  const next =
    kind === "next-app"
      ? insertNextJsonLd(src, data, "organization")
      : insertJsonLd(src, data, "organization");
  if (next === src) return null;
  return draft(
    i,
    "Marker",
    "Tell Google and AI who the business is with structured data",
    "The site had no business schema, so search engines and AI assistants could not read the name, address and contact details as facts. This adds Organization schema built from the confirmed fact registry.",
    [{ path: layout, content: next }],
  );
};

// ---------------------------------------------------------------------------
// Scribe (titles and descriptions)
// ---------------------------------------------------------------------------

/** Cuts at a word boundary and ends cleanly, never mid word. */
export function fitText(text: string, min: number, max: number, padWith = ""): string {
  let t = stripDashes(text).replace(/\s+/g, " ").trim();
  if (t.length < min && padWith) t = `${t.replace(/[.\s]+$/, "")}. ${padWith}`.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return `${cut.slice(0, at > min ? at : max).replace(/[,;:\s]+$/, "")}${/[.!?]$/.test(cut.slice(0, at)) ? "" : "."}`.slice(
    0,
    max,
  );
}

async function writeMeta(
  i: FixInput,
  page: FixInput["pages"][number] | undefined,
): Promise<{ title: string; description: string }> {
  const name = brand(i);
  const topic = (page?.h1 ?? page?.title ?? name).replace(/\s*[|]\s*.*$/, "").trim();
  if (i.llm) {
    const res = await i.llm.mid.complete({
      system:
        "You write search titles and meta descriptions for small business websites. Plain English, no hype, no em dashes. Never invent facts, numbers or claims that are not in the page data. Reply with exactly two lines: TITLE: ... and DESCRIPTION: ...",
      prompt: `Brand: ${name}\nPage topic: ${topic}\nCurrent title: ${page?.title ?? ""}\nCurrent description: ${page?.description ?? ""}\nTitle 30 to 60 characters, description 120 to 155 characters.\nBanned claims: ${(i.bannedClaims ?? []).join("; ") || "none"}`,
      maxTokens: 200,
    });
    const title = res.text.match(/TITLE:\s*(.+)/)?.[1]?.trim();
    const description = res.text.match(/DESCRIPTION:\s*(.+)/)?.[1]?.trim();
    if (title && description)
      return { title: fitText(title, 30, 65), description: fitText(description, 70, 160) };
  }
  const title = fitText(
    topic.toLowerCase() === name.toLowerCase() ? `${name}, official website` : `${topic} | ${name}`,
    30,
    65,
    name,
  );
  const base =
    page?.description && !/[a-z]{3,}\.$/i.test(page.description.slice(-12))
      ? page.description
      : `${topic}. ${name}: see what we do, our work and how to get in touch.`;
  return { title, description: fitText(base, 70, 158, `Learn more about ${name}.`) };
}

export const scribeMeta: Fixer = async (i) => {
  const { files, kind } = await ctx(i);
  const path = pathOf(i.issue.pageUrl);
  const file = fileForPath(kind, files, path);
  if (!file) throw new NeedsCodingAgentError(`No source file found for ${path}`);
  const page = i.pages.find((p) => pathOf(p.url) === path);
  const meta = await writeMeta(i, page);
  const src = (await i.repo.read(file)) ?? "";
  const next =
    kind === "next-app" || kind === "next-pages"
      ? setNextMetadata(src, meta)
      : setHtmlDescription(setHtmlTitle(src, meta.title), meta.description);
  return draft(
    i,
    "Scribe",
    `Rewrite the search title and description for ${path === "/" ? "the home page" : path}`,
    `The title or description was missing, duplicated or cut off mid word, which lowers clicks from Google. New title: "${meta.title}". New description: "${meta.description}".`,
    [{ path: file, content: next }],
  );
};

// ---------------------------------------------------------------------------
// Lantern (alt text, H1)
// ---------------------------------------------------------------------------

/** Plain alt text from a file name: "team-photo_2.jpg" becomes "Team photo". ESTIMATED quality. */
export function altFromFilename(src: string): string | null {
  const file = decodeURIComponent(src.split("?")[0]!.split("/").pop() ?? "");
  const words = file
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b(img|image|photo|pic|dsc|final|copy|v\d+|\d+)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (words.length < 3) return null;
  return words.charAt(0).toUpperCase() + words.slice(1).toLowerCase();
}

export const lanternAlt: Fixer = async (i) => {
  const { files, kind } = await ctx(i);
  const path = pathOf(i.issue.pageUrl);
  const file = fileForPath(kind, files, path);
  if (!file || kind !== "static")
    throw new NeedsCodingAgentError("Alt text in components needs the coding agent");
  const src = (await i.repo.read(file)) ?? "";
  const name = brand(i);
  const { html, changed } = addImageAlts(src, (s) => altFromFilename(s) ?? `${name} image`);
  if (!changed) return null;
  return draft(
    i,
    "Lantern",
    `Describe ${changed} image${changed === 1 ? "" : "s"} for search and screen readers`,
    "Images had no alt text, so Google image search and people using screen readers could not tell what they show. Alt text was written from each file name; review the wording before approving.",
    [{ path: file, content: html }],
  );
};

export const lanternH1: Fixer = async (i) => {
  const { files, kind } = await ctx(i);
  const path = pathOf(i.issue.pageUrl);
  const file = fileForPath(kind, files, path);
  if (!file || kind !== "static")
    throw new NeedsCodingAgentError("Heading changes in components need the coding agent");
  const src = (await i.repo.read(file)) ?? "";
  const page = i.pages.find((p) => pathOf(p.url) === path);
  const { html, changed } = ensureSingleH1(src, page?.title?.replace(/\s*[|].*$/, "") ?? brand(i));
  if (!changed) return null;
  return draft(
    i,
    "Lantern",
    `Give ${path === "/" ? "the home page" : path} one clear main heading`,
    "The page had no H1 or several, which weakens the topic signal for Google and confuses screen readers.",
    [{ path: file, content: html }],
  );
};

// ---------------------------------------------------------------------------
// Sprinter
// ---------------------------------------------------------------------------

export const sprinterLazy: Fixer = async (i) => {
  const { files, kind } = await ctx(i);
  const path = pathOf(i.issue.pageUrl);
  const file = fileForPath(kind, files, path);
  if (!file || kind !== "static")
    throw new NeedsCodingAgentError("Image loading in components needs the coding agent");
  const src = (await i.repo.read(file)) ?? "";
  const { html, changed } = addLazyLoading(src, 2);
  if (!changed) return null;
  return draft(
    i,
    "Sprinter",
    `Load ${changed} below the fold image${changed === 1 ? "" : "s"} and video${changed === 1 ? "" : "s"} only when needed`,
    "Every image and video loaded at once, which slowed the first screen. Images further down now load as visitors scroll, and videos no longer download in full before play.",
    [{ path: file, content: html }],
  );
};

/** Which fixer handles which rule in P3. Rules without a fixer go to the coding agent or a fix pack. */
export const FIXERS: Record<string, Fixer> = {
  R002: gatekeeperSoft404,
  R003: withExternalLinks(gatekeeperRedirects),
  R004: gatekeeperRobots,
  R006: cartographerSitemap,
  R011: scribeMeta,
  R012: lanternH1,
  R014: lanternAlt,
  R015: markerSchema,
  R018: cartographerLlms,
  // R029 covers two different faults: a picture larger than its slot, which only a smaller file
  // fixes, and one that loads before it is needed, which is a source change. The evidence says
  // which, so the right one is chosen rather than always trying the same.
  R029: async (i) => {
    const oversized = (i.issue.evidence?.snippets ?? []).some((s) => /oversized/i.test(s.label));
    return oversized ? sprinterResize(i) : sprinterLazy(i);
  },
  R031: cartographerSitemap,
  // P7 builders
  R001: rendererPrerender,
  R008: cartographerLinks,
  R010: polyglotHreflang,
  R028: architectLegal,
  R003_EXTERNAL: gatekeeperOutbound,
  // The seven that had no fix at all, so every one of their issues reported "nothing to fix".
  R005: gatekeeperRedirectChains,
  R007: architectEntityPages,
  R016: markerSchemaValid,
  R017: scribeFactBlock,
  R020: ledgerNap,
  R026: lanternPopup,
  R027: lanternContrast,
};
