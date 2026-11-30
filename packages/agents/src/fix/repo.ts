// Where things live in a client repo, and small, careful source edits for static HTML and Next.js.

/**
 * "spa" is a client rendered app (Vite or Create React App): one index.html plus a bundle that draws every
 * page in the browser. It looks like a static site in the file list, but a file per page edit cannot work
 * there: bots see the same near empty shell on every address.
 */
export type ProjectKind = "static" | "spa" | "next-app" | "next-pages" | "astro" | "unknown";

export function projectKind(files: string[]): ProjectKind {
  const has = (re: RegExp) => files.some((f) => re.test(f));
  if (has(/^(src\/)?app\/layout\.(tsx|jsx|ts|js)$/)) return "next-app";
  if (has(/^(src\/)?pages\/_app\.(tsx|jsx|ts|js)$/)) return "next-pages";
  if (has(/^astro\.config\.(mjs|ts|js)$/)) return "astro";
  if (has(/^vite\.config\.(ts|js|mjs|cts|mts)$/)) return "spa";
  // Create React App: public/index.html plus a src entry, with react-scripts in package.json.
  if (has(/^public\/index\.html$/) && has(/^src\/index\.(tsx|jsx|ts|js)$/)) return "spa";
  if (has(/^(public\/)?index\.html$/)) return "static";
  return "unknown";
}

/** Folder whose files are served at the site root (robots.txt, sitemap.xml, llms.txt). */
export function publicDir(kind: ProjectKind, files: string[]): string {
  if (kind === "next-app" || kind === "next-pages" || kind === "astro" || kind === "spa") return "public/";
  if (files.includes("index.html")) return "";
  if (files.includes("public/index.html")) return "public/";
  return "public/";
}

/** The source file that renders a URL path, or null when it cannot be told. */
export function fileForPath(kind: ProjectKind, files: string[], urlPath: string): string | null {
  const p = urlPath.replace(/\/+$/, "").replace(/^\/+/, "");
  if (kind === "static") {
    const root = files.includes("index.html") ? "" : "public/";
    const candidates = p === "" ? [`${root}index.html`] : [`${root}${p}.html`, `${root}${p}/index.html`];
    return candidates.find((c) => files.includes(c)) ?? null;
  }
  if (kind === "next-app") {
    const segs = p === "" ? [] : p.split("/");
    const re = new RegExp(
      `^(src/)?app/${segs.map((s) => `(\\([^/]+\\)/)*${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`).join("")}(\\([^/]+\\)/)*page\\.(tsx|jsx|ts|js)$`,
    );
    return files.find((f) => re.test(f)) ?? null;
  }
  if (kind === "next-pages") {
    const base = p === "" ? "index" : p;
    return files.find((f) => new RegExp(`^(src/)?pages/${base}(/index)?\\.(tsx|jsx|ts|js)$`).test(f)) ?? null;
  }
  if (kind === "astro") {
    const base = p === "" ? "index" : p;
    return files.find((f) => new RegExp(`^src/pages/${base}(/index)?\\.astro$`).test(f)) ?? null;
  }
  return null;
}

export function layoutFile(kind: ProjectKind, files: string[]): string | null {
  if (kind === "next-app") return files.find((f) => /^(src\/)?app\/layout\.(tsx|jsx|ts|js)$/.test(f)) ?? null;
  if (kind === "static")
    return files.includes("index.html")
      ? "index.html"
      : files.includes("public/index.html")
        ? "public/index.html"
        : null;
  return null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------------------
// Static HTML edits
// ---------------------------------------------------------------------------

export function setHtmlTitle(html: string, title: string): string {
  if (/<title>[\s\S]*?<\/title>/i.test(html))
    return html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
  return html.replace(/<head([^>]*)>/i, `<head$1>\n<title>${esc(title)}</title>`);
}

export function setHtmlDescription(html: string, description: string): string {
  const tag = `<meta name="description" content="${esc(description)}">`;
  if (/<meta[^>]+name=["']description["'][^>]*>/i.test(html))
    return html.replace(/<meta[^>]+name=["']description["'][^>]*>/i, tag);
  return html.replace(/<\/title>/i, `</title>\n${tag}`);
}

export function insertJsonLd(html: string, data: object, id: string): string {
  const block = `<script type="application/ld+json" data-autopilot="${id}">${JSON.stringify(data)}</script>`;
  const existing = new RegExp(
    `<script type="application/ld\\+json" data-autopilot="${id}">[\\s\\S]*?</script>`,
  );
  if (existing.test(html)) return html.replace(existing, block);
  return html.replace(/<\/head>/i, `${block}\n</head>`);
}

/** Adds alt text to images that have none. `altFor` returns null to leave an image alone. */
export function addImageAlts(
  html: string,
  altFor: (src: string) => string | null,
): { html: string; changed: number } {
  let changed = 0;
  const out = html.replace(/<img\b([^>]*?)(\/?)>/gi, (tag, attrs: string, slash: string) => {
    if (/\balt\s*=/i.test(attrs)) return tag;
    const src = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
    const alt = altFor(src);
    if (!alt) return tag;
    changed++;
    return `<img${attrs} alt="${esc(alt)}"${slash}>`;
  });
  return { html: out, changed };
}

/** Lazy loads every image after the first `eager` ones and stops videos from preloading everything. */
export function addLazyLoading(html: string, eager = 2): { html: string; changed: number } {
  let seen = 0;
  let changed = 0;
  let out = html.replace(/<img\b([^>]*?)(\/?)>/gi, (tag, attrs: string, slash: string) => {
    seen++;
    if (seen <= eager || /\bloading\s*=/i.test(attrs)) return tag;
    changed++;
    return `<img${attrs} loading="lazy" decoding="async"${slash}>`;
  });
  out = out.replace(/<video\b([^>]*)>/gi, (tag, attrs: string) => {
    if (/preload\s*=\s*["']auto["']/i.test(attrs)) {
      changed++;
      return `<video${attrs.replace(/preload\s*=\s*["']auto["']/i, 'preload="metadata"')}>`;
    }
    return tag;
  });
  return { html: out, changed };
}

/** Makes the first H2 the page H1 when there is no H1. */
export function ensureSingleH1(html: string, fallbackText: string): { html: string; changed: boolean } {
  const h1s = html.match(/<h1\b/gi)?.length ?? 0;
  if (h1s === 1) return { html, changed: false };
  if (h1s > 1) {
    let n = 0;
    const out = html.replace(/<(\/?)h1\b/gi, (m, slash: string) => {
      if (!slash) n++;
      return n > 1 ? `<${slash}h2` : m;
    });
    return { html: out, changed: true };
  }
  if (/<h2\b/i.test(html)) {
    return { html: html.replace(/<h2\b([^>]*)>([\s\S]*?)<\/h2>/i, "<h1$1>$2</h1>"), changed: true };
  }
  return {
    html: html.replace(/<(main|body)([^>]*)>/i, `<$1$2>\n<h1>${esc(fallbackText)}</h1>`),
    changed: true,
  };
}

// ---------------------------------------------------------------------------
// Next.js App Router edits
// ---------------------------------------------------------------------------

/** Sets title and description in a page's `export const metadata`, adding it when missing. */
export function setNextMetadata(source: string, meta: { title?: string; description?: string }): string {
  const lit = (s: string) => JSON.stringify(s);
  const block = /export\s+const\s+metadata(\s*:\s*Metadata)?\s*=\s*\{([\s\S]*?)\n?\};?/;
  const m = source.match(block);
  if (!m) {
    const fields = [
      meta.title ? `  title: ${lit(meta.title)},` : "",
      meta.description ? `  description: ${lit(meta.description)},` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const decl = `export const metadata = {\n${fields}\n};\n`;
    const lastImport = [...source.matchAll(/^import .*$/gm)].pop();
    if (!lastImport) return `${decl}\n${source}`;
    const at = lastImport.index! + lastImport[0].length;
    return `${source.slice(0, at)}\n\n${decl}${source.slice(at)}`;
  }
  let body = m[2]!;
  for (const [key, value] of Object.entries(meta)) {
    if (!value) continue;
    const re = new RegExp(`(\\b${key}\\s*:\\s*)(["'\`])[\\s\\S]*?\\2`);
    body = re.test(body)
      ? body.replace(re, `$1${lit(value)}`)
      : `${body.replace(/\s*$/, "")}\n  ${key}: ${lit(value)},`;
  }
  return source.replace(block, `export const metadata${m[1] ?? ""} = {${body}\n};`);
}

/** Adds a JSON-LD script to the root layout body. */
export function insertNextJsonLd(layout: string, data: object, id: string): string {
  const tag = `<script type="application/ld+json" data-autopilot="${id}" dangerouslySetInnerHTML={{ __html: ${JSON.stringify(JSON.stringify(data))} }} />`;
  const existing = new RegExp(`<script type="application/ld\\+json" data-autopilot="${id}"[\\s\\S]*?/>`);
  if (existing.test(layout)) return layout.replace(existing, tag);
  return layout.replace(/<body([^>]*)>/, `<body$1>\n        ${tag}`);
}
