// Working out which source file draws a given page on a site built in the browser.
//
// On a site where every page is a file, this question is trivial. On a React or Vue app it is the
// whole difficulty: the address is decided by a router, the page is a component somewhere under
// src, and the thing that actually needs changing is often a component that page uses rather than
// the page itself.
//
// Nothing here is specific to any client or trade. It reads the router the project already has,
// and falls back to matching names only when there is no router to read.

export interface FileSource {
  path: string;
  read: (path: string) => Promise<string | null>;
}

/** A guess at which file draws a path, best first, with why it was chosen. */
export interface Candidate {
  path: string;
  reason: string;
}

const PAGE_DIRS = /(^|\/)(pages|views|routes|screens)\//i;
const COMPONENT = /\.(tsx|jsx|vue|svelte)$/i;

const slugOf = (urlPath: string) =>
  urlPath
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean);

/**
 * Reads the project's route table, which is the only place that truly knows the answer.
 *
 * Routers are written in many shapes, so rather than parse the file properly this looks for the
 * path next to an import, which every common shape has in some form:
 *   { path: "contact", lazy: page(() => import("./pages/Contact")) }
 *   <Route path="/contact" element={<Contact />} />
 */
/**
 * Splits a route table into one string per route entry.
 *
 * Walks the braces so a nested entry stays with its own path, which a regular expression cannot do.
 */
export function routeEntries(source: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  for (let n = 0; n < source.length; n += 1) {
    const ch = source[n];
    if (ch === "{") {
      if (depth === 0) start = n;
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        out.push(source.slice(start, n + 1));
        start = -1;
      }
      if (depth < 0) depth = 0;
    }
  }
  // Nested entries matter as much as top level ones, so each is split again.
  return out.flatMap((entry) => {
    const inner = entry.slice(1, -1);
    const nested = inner.includes("{") ? routeEntries(inner) : [];
    return [entry, ...nested];
  });
}

export function routesFrom(source: string): { path: string; module: string }[] {
  const out: { path: string; module: string }[] = [];

  // A path and an import belonging to the same route entry.
  //
  // Matched within one entry rather than across a window of characters. A route table nests, and
  // some entries run to a dozen lines, so a loose window pairs one route's path with the next
  // route's import: /contact then resolves to the About page, which is worse than finding nothing.
  // Entries are split on the commas that separate them at brace depth zero.
  for (const entry of routeEntries(source)) {
    const path = /(?:^|[{,\s])path:\s*["'`]([^"'`]*)["'`]/.exec(entry)?.[1];
    const isIndex = /(?:^|[{,\s])index:\s*true/.test(entry);
    const module = /import\(\s*["'`]([^"'`]+)["'`]\s*\)/.exec(entry)?.[1];
    if (!module) continue;
    if (path !== undefined) out.push({ path, module });
    else if (isIndex) out.push({ path: "", module });
  }

  // JSX routes naming a component, which is then resolved through the file's imports.
  const jsx = /<Route\b[^>]*path=["'`]([^"'`]+)["'`][^>]*element=\{\s*<\s*(\w+)/g;
  const imports = new Map<string, string>();
  for (const m of source.matchAll(/import\s+(\w+)\s+from\s+["'`]([^"'`]+)["'`]/g))
    if (m[1] && m[2]) imports.set(m[1], m[2]);
  for (const m of source.matchAll(jsx)) {
    const module = imports.get(m[2] ?? "");
    if (m[1] !== undefined && module) out.push({ path: m[1], module });
  }
  return out;
}

/** Turns an import specifier into the repo path it refers to. */
export function resolveModule(module: string, files: string[], fromFile: string): string | null {
  const bare = module.replace(/^@\//, "src/").replace(/^\.\//, `${fromFile.replace(/\/[^/]+$/, "")}/`);
  const cleaned = bare.replace(/^\.\.\//, "").replace(/\/+/g, "/");
  const tries = [
    cleaned,
    ...[".tsx", ".jsx", ".ts", ".js", ".vue", ".svelte"].map((e) => `${cleaned}${e}`),
    ...[".tsx", ".jsx", ".ts", ".js"].map((e) => `${cleaned}/index${e}`),
  ];
  for (const t of tries) {
    const hit = files.find((f) => f === t || f.endsWith(`/${t}`));
    if (hit) return hit;
  }
  // Last resort: the file name alone, which is right far more often than it is wrong.
  const name = cleaned.split("/").pop() ?? "";
  if (!name) return null;
  return (
    files.find((f) => COMPONENT.test(f) && f.toLowerCase().endsWith(`/${name.toLowerCase()}.tsx`)) ?? null
  );
}

/** Files the given file imports from inside the project, which is where a fault often really is. */
export function localImports(source: string, files: string[], fromFile: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/from\s+["'`](\.[^"'`]+|@\/[^"'`]+)["'`]/g)) {
    const resolved = resolveModule(m[1] ?? "", files, fromFile);
    if (resolved && !out.includes(resolved)) out.push(resolved);
  }
  return out;
}

/**
 * The files most likely to draw this page, nearest first.
 *
 * The router is read first because it is the project's own answer. Name matching is the fallback,
 * and the home page is treated as a special case only because "/" has no name to match on, which is
 * a fact about URLs rather than about any client.
 */
export async function componentsForPage(
  urlPath: string,
  files: string[],
  read: (p: string) => Promise<string | null>,
): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const add = (path: string, reason: string) => {
    if (path && !out.some((c) => c.path === path)) out.push({ path, reason });
  };

  const routerFiles = files.filter((f) => /(^|\/)(routes?|router|App)\.(tsx|jsx|ts|js)$/i.test(f));
  for (const routerFile of routerFiles) {
    const source = (await read(routerFile)) ?? "";
    const routes = routesFrom(source);
    if (!routes.length) continue;
    const wanted = slugOf(urlPath);
    for (const route of routes) {
      const got = slugOf(route.path);
      const matches =
        (wanted.length === 0 && (route.path === "/" || route.path === "" || route.path === "index")) ||
        (got.length > 0 && got.length === wanted.length && got.every((s, n) => s === wanted[n] || s.startsWith(":")));
      if (!matches) continue;
      const resolved = resolveModule(route.module, files, routerFile);
      if (resolved) add(resolved, `the router sends ${urlPath || "/"} to this file`);
    }
  }

  if (!out.length) {
    const wanted = slugOf(urlPath);
    const name = wanted[wanted.length - 1] ?? "home";
    const squashed = name.replace(/-/g, "").toLowerCase();
    for (const f of files) {
      if (!COMPONENT.test(f) || !PAGE_DIRS.test(f)) continue;
      const base = (f.split("/").pop() ?? "").replace(COMPONENT, "").replace(/-/g, "").toLowerCase();
      if (base === squashed || (wanted.length === 0 && (base === "home" || base === "index")))
        add(f, `its name matches ${urlPath || "the home page"}`);
    }
  }

  // Whatever the page itself pulls in, because the fault is often one level down.
  //
  // Only the files that draw something. A page imports its data and its schema helpers as well as
  // its components, and those were filling the few slots a fix gets: on a blog post the list came
  // back as the page, then its posts, then its schema, leaving one slot for the component that
  // actually renders the images being complained about. Nothing that renders can be fixed by
  // editing a list of data, so files with no markup in them are left out.
  const pages = [...out];
  const extra: Candidate[] = [];
  for (const candidate of pages) {
    const source = (await read(candidate.path)) ?? "";
    for (const imported of localImports(source, files, candidate.path)) {
      if (out.some((c) => c.path === imported) || extra.some((c) => c.path === imported)) continue;
      const importedSource = (await read(imported)) ?? "";
      if (!rendersMarkup(importedSource)) continue;
      extra.push({ path: imported, reason: `${candidate.path.split("/").pop()} uses this` });
    }
  }
  for (const c of extra) add(c.path, c.reason);

  // The shell every page is drawn inside, last.
  //
  // A navigation bar and a footer appear on every page but belong to none of them, so a fault in
  // one is reported against whichever page it was seen on. Without these, a complaint about the
  // logo on a blog page offered only the blog files, and the one thing that could be changed was
  // never in the list.
  for (const path of files) {
    if (!/(^|\/)(App|Layout|Navigation|Nav|Header|Footer|Shell)\.(tsx|jsx|vue|svelte)$/i.test(path)) continue;
    if (out.some((c) => c.path === path)) continue;
    const source = (await read(path)) ?? "";
    if (rendersMarkup(source)) add(path, "every page is drawn inside this");
  }
  return out;
}

/**
 * Whether a file draws anything, as opposed to holding data or helpers.
 *
 * A fix changes what a visitor or a crawler sees, so a file with no markup in it cannot be the
 * answer however closely it is related to the page.
 */
export function rendersMarkup(source: string): boolean {
  // A returned or nested tag, which is what drawing looks like. A bare `<T>` is a type parameter,
  // not markup, and matching it let data files back into a list meant for files that render.
  return /(?:return\s*\(?\s*<[A-Za-z]|=>\s*\(?\s*<[A-Za-z]|>\s*\n?\s*<[A-Za-z]|<\/[A-Za-z][\w.-]*>)/.test(source);
}
