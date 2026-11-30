// Renderer, R001: bots must get the full page. For static sites whose script writes a literal block of HTML
// into an element (el.innerHTML = "..."), the literal goes straight into the HTML and the script stops
// writing it. Frameworks need SSR or prerendering (coding agent); locked builders use the edge layer.
import { NeedsCodingAgentError } from "../fix/types";
import type { FixDraft, FixInput, Fixer } from "../fix/types";
import { fileForPath } from "../fix/repo";
import { draftFor, pathOf, repoContext } from "./common";

const ASSIGN_RE =
  /document\s*\.\s*(?:getElementById\(\s*(["'])([\w-]+)\1\s*\)|querySelector\(\s*(["'])#([\w-]+)\3\s*\))\s*\.\s*innerHTML\s*=\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\$]|\\.)*`)\s*;?/g;

/** Value of a JavaScript string literal (quotes included), or null when it is not a plain literal. */
export function jsStringValue(lit: string): string | null {
  const q = lit[0];
  if (!q || lit[lit.length - 1] !== q) return null;
  const body = lit.slice(1, -1);
  if (q === "`" && body.includes("${")) return null;
  return body.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/gs, (_, c: string) => {
    if (c.startsWith("u{")) return String.fromCodePoint(parseInt(c.slice(2, -1), 16));
    if (c.startsWith("u") && c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
    if (c.startsWith("x") && c.length === 3) return String.fromCharCode(parseInt(c.slice(1), 16));
    return ({ n: "\n", t: "\t", r: "\r", "0": "\0" } as Record<string, string>)[c] ?? c;
  });
}

/**
 * Moves literal innerHTML assignments into the page. Each assignment is replaced by a comment, so the
 * script stays in place but no longer rewrites the content people and bots now both get in the HTML.
 */
export function inlineScriptContent(html: string): { html: string; moved: string[] } {
  const elementRe = (id: string) =>
    new RegExp(`(<([a-z][\\w-]*)\\b[^>]*\\bid=["']${id}["'][^>]*>)([\\s\\S]*?)(</\\2>)`, "i");
  const inserts: { id: string; value: string }[] = [];
  let out = html.replace(
    /<script\b(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi,
    (whole, attrs: string, code: string) => {
      if (/type=["'](?!text\/javascript|module)[^"']*["']/i.test(attrs)) return whole;
      const next = code.replace(
        ASSIGN_RE,
        (
          stmt: string,
          _q1: string,
          id1: string | undefined,
          _q2: string,
          id2: string | undefined,
          lit: string,
        ) => {
          const id = id1 ?? id2!;
          const value = jsStringValue(lit);
          if (value === null || !elementRe(id).test(html) || inserts.some((x) => x.id === id)) return stmt;
          inserts.push({ id, value });
          return `/* #${id} content is now in the HTML, so bots and people get the same page */`;
        },
      );
      return next === code ? whole : whole.replace(code, () => next);
    },
  );
  for (const { id, value } of inserts)
    out = out.replace(
      elementRe(id),
      (_m, open: string, _tag: string, _inner: string, close: string) => `${open}${value}${close}`,
    );
  return { html: out, moved: inserts.map((x) => x.id) };
}

/** Versions pinned on purpose: a client build must not change under the site owner's feet. */
const PRERENDER_DEPS: Record<string, string> = {
  "@prerenderer/renderer-puppeteer": "1.2.4",
  "@prerenderer/rollup-plugin": "0.3.12",
  puppeteer: "25.19.0",
};
const MAX_PRERENDER_ROUTES = 60;

/** The addresses worth prerendering: the public pages the crawl actually found, home page first. */
export function prerenderRoutes(pages: { url: string; status: number; private?: boolean }[]): string[] {
  const paths = pages
    .filter((p) => p.status >= 200 && p.status < 300 && !p.private)
    .map((p) => pathOf(p.url))
    .filter((p) => !/\.[a-z0-9]{2,4}$/i.test(p));
  const unique = Array.from(new Set(["/", ...paths])).sort((a, b) =>
    a === "/" ? -1 : b === "/" ? 1 : a.localeCompare(b),
  );
  return unique.slice(0, MAX_PRERENDER_ROUTES);
}

/** Adds the plugin import and the plugin call as the last entry of the `plugins` array. */
export function addPrerenderPlugin(config: string, routes: string[]): string | null {
  if (/@prerenderer\/rollup-plugin/.test(config)) return null;
  const call = [
    "    prerender({",
    "      routes: [",
    routes.map((r) => `        ${JSON.stringify(r)},`).join("\n"),
    "      ],",
    '      renderer: "@prerenderer/renderer-puppeteer",',
    "      rendererOptions: {",
    "        // Wait for the app to draw the page, then save the HTML it produced.",
    "        renderAfterTime: 2000,",
    "        maxConcurrentRoutes: 2,",
    '        launchOptions: { args: ["--no-sandbox", "--disable-dev-shm-usage"] },',
    "      },",
    "    }),",
  ].join("\n");
  const m = config.match(/plugins\s*:\s*\[/);
  if (m?.index === undefined) return null;
  const open = m.index + m[0].length;
  let depth = 1;
  let i = open;
  for (; i < config.length && depth > 0; i++) {
    const c = config[i];
    if (c === "[") depth++;
    else if (c === "]") depth--;
  }
  if (depth !== 0) return null;
  const close = i - 1;
  const inner = config.slice(open, close);
  const needsComma = inner.trim().length > 0 && !/,\s*$/.test(inner);
  const withPlugin = `${config.slice(0, close)}${needsComma ? "," : ""}\n${call}\n  ${config.slice(close)}`;
  return `import prerender from "@prerenderer/rollup-plugin";\n${withPlugin}`;
}

/** Adds the pinned prerender packages to devDependencies. */
export function addPrerenderDeps(packageJson: string): string {
  const pkg = JSON.parse(packageJson) as { devDependencies?: Record<string, string> };
  pkg.devDependencies = Object.fromEntries(
    Object.entries({ ...(pkg.devDependencies ?? {}), ...PRERENDER_DEPS }).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
  );
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/**
 * A client rendered app (Vite) ships one near empty HTML shell for every address, so crawlers read nothing
 * and every page shares one title. Prerendering runs the app once per address at build time and saves the
 * finished HTML, which fixes the empty page and the shared titles together.
 */
async function viteSpaPrerender(i: FixInput, files: string[]): Promise<FixDraft | null> {
  const configPath = files.find((f) => /^vite\.config\.(ts|js|mjs|cts|mts)$/.test(f));
  if (!configPath)
    throw new NeedsCodingAgentError("Prerendering needs the coding agent: no vite config found");
  const config = await i.repo.read(configPath);
  const packageJson = await i.repo.read("package.json");
  if (!config || !packageJson)
    throw new NeedsCodingAgentError("Prerendering needs the coding agent: the build files could not be read");
  // Some builds already render every page (vite-react-ssg, vite-ssg, a prerender plugin, react-snap).
  // A second renderer on top of the first would fight it and break the build, so there is nothing to do.
  if (/vite-(react-)?ssg|@prerenderer\/|vite-plugin-prerender|react-snap/.test(packageJson)) return null;
  const routes = prerenderRoutes(i.pages);
  const nextConfig = addPrerenderPlugin(config, routes);
  if (!nextConfig)
    throw new NeedsCodingAgentError(
      "Prerendering needs the coding agent: the vite config has no plugins list, or prerendering is already set up",
    );
  return draftFor(
    i,
    "Renderer",
    `Show real page content to search engines and AI on all ${routes.length} pages`,
    [
      "Every address serves the same near empty file today, so crawlers read almost nothing and all pages share one title.",
      "This runs the site once per address while it builds and saves the finished HTML, so bots get the same page people see.",
      `What changes: the build adds a prerender step for ${routes.length} addresses, takes a few minutes longer, and downloads a browser the first time.`,
      "What does not change: the site itself, its code, and how it behaves for visitors.",
      "A real 404 status for missing addresses can follow once this is live, because that means dropping the catch all rule in vercel.json.",
    ].join(" "),
    [
      { path: configPath, content: nextConfig },
      { path: "package.json", content: addPrerenderDeps(packageJson) },
    ],
    "red",
  );
}

export const rendererPrerender: Fixer = async (i) => {
  const { files, kind } = await repoContext(i);
  if (kind === "spa") return viteSpaPrerender(i, files);
  if (kind !== "static") throw new NeedsCodingAgentError("SSR or prerender needs the coding agent");
  const path = pathOf(i.issue.pageUrl ?? i.issue.evidence.urls[0]);
  const file = fileForPath(kind, files, path);
  if (!file) throw new NeedsCodingAgentError(`No source file found for ${path}`);
  const src = (await i.repo.read(file)) ?? "";
  const { html, moved } = inlineScriptContent(src);
  if (!moved.length)
    throw new NeedsCodingAgentError(
      "The script builds this content in a way a template cannot copy; SSR or prerender needs the coding agent",
    );
  return draftFor(
    i,
    "Renderer",
    `Put the script built content of ${path === "/" ? "the home page" : path} into the HTML`,
    `Search and AI crawlers read the page before scripts run, so they saw an empty block. The same content now ships in the HTML (${moved.length} block${moved.length > 1 ? "s" : ""}), so bots and people get the same page.`,
    [{ path: file, content: html }],
  );
};
