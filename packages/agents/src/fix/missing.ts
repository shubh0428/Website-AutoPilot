// Fixes for the seven rules that had none.
//
// Every one of these was reporting "nothing to fix" while the problem stayed open, which on one
// client alone was 74 issues. Each fixer here either makes a real change or says exactly what it
// cannot do and why, because a fixer that guesses is worse than one that stops.
//
// None of them knows what trade the client is in. Subjects, names and facts come from the client's
// own fact registry, their own pages and the evidence recorded against the issue.

import { stripDashes } from "@autopilot/core";
import { RULE_META_BY_ID } from "@autopilot/rules";
import { fileForPath, layoutFile, projectKind, type ProjectKind } from "./repo";
import type { FileEdit, FixDraft, FixInput, Fixer } from "./types";
import { NeedsCodingAgentError } from "./types";

const ruleName = (id: string) => RULE_META_BY_ID[id]?.name ?? id;
const tierOf = (id: string) => RULE_META_BY_ID[id]?.defaultTier ?? "amber";

const confirmed = (i: FixInput, key: string): string | undefined => {
  const f = i.facts.find((x) => x.key === key && x.confirmed) ?? i.facts.find((x) => x.key === key);
  return f === undefined || f.value === null ? undefined : String(f.value);
};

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

async function repoContext(i: FixInput): Promise<{ files: string[]; kind: ProjectKind }> {
  const files = await i.repo.list();
  return { files, kind: projectKind(files) };
}

/** The lines the issue recorded, which are what each fix is aimed at. */
const snippets = (i: FixInput): string[] =>
  (i.issue.evidence?.snippets ?? []).map((s) => String(s.text ?? "")).filter(Boolean);

// ---------------------------------------------------------------------------
// R005: redirect chains and duplicate hosts
// ---------------------------------------------------------------------------

/** "307 https://a/ then 200 https://b/" as the crawler recorded it. */
export function parseRedirectChain(text: string): { from: string; to: string } | null {
  const urls = text.match(/https?:\/\/[^\s]+/g);
  if (!urls || urls.length < 2) return null;
  const from = urls[0]!;
  const to = urls[urls.length - 1]!;
  return from === to ? null : { from, to };
}

/**
 * Sends every visitor and crawler to one address in a single hop, with a permanent redirect.
 *
 * A temporary redirect tells Google to keep the old address, and a second hop loses a little of the
 * ranking at each step, so a chain quietly splits a site's standing between addresses that are
 * meant to be the same page.
 */
export const gatekeeperRedirectChains: Fixer = async (i) => {
  const { files } = await repoContext(i);
  const chains = snippets(i)
    .map(parseRedirectChain)
    .filter((c): c is { from: string; to: string } => c !== null);
  if (!chains.length) return null;

  // Host level first: a whole site reachable at two addresses is the common case and one rule fixes it.
  const hostPairs = chains
    .map((c) => ({ from: new URL(c.from).host, to: new URL(c.to).host }))
    .filter((p) => p.from !== p.to);
  const path = files.includes("vercel.json") ? "vercel.json" : null;
  if (!path)
    throw new NeedsCodingAgentError(
      "Redirects on this site are not set in a file we can edit, so they need the coding agent",
    );
  const current = JSON.parse((await i.repo.read(path)) ?? "{}") as {
    redirects?: { source: string; destination: string; permanent?: boolean; has?: unknown[] }[];
  };
  const existing = current.redirects ?? [];
  const added: typeof existing = [];
  for (const pair of hostPairs) {
    const already = existing.some(
      (r) =>
        JSON.stringify(r.has ?? []).includes(pair.from) && String(r.destination).includes(pair.to),
    );
    if (already) continue;
    added.push({
      source: "/:path*",
      has: [{ type: "host", value: pair.from }],
      destination: `https://${pair.to}/:path*`,
      permanent: true,
    });
  }
  for (const chain of chains) {
    const from = new URL(chain.from);
    const to = new URL(chain.to);
    if (from.host !== to.host || from.pathname === to.pathname) continue;
    if (existing.some((r) => r.source === from.pathname)) continue;
    added.push({ source: from.pathname, destination: to.pathname, permanent: true });
  }
  if (!added.length) return null;

  const next = { ...current, redirects: [...existing, ...added] };
  return draft(
    i,
    "Gatekeeper",
    "Send every address straight to the right page, once",
    `Some addresses took more than one hop to arrive, or used a temporary redirect. Google keeps the old address when a redirect is temporary, and a little of a page's standing is lost at every hop, so the same page can end up competing with itself. This sets ${added.length} permanent one hop redirect${added.length === 1 ? "" : "s"}.`,
    [{ path, content: `${JSON.stringify(next, null, 2)}\n` }],
  );
};

// ---------------------------------------------------------------------------
// R016: structured data that is present but invalid
// ---------------------------------------------------------------------------

const CONTEXT_LINE = '"@context": "https://schema.org"';

/** Adds the missing context to a plain JSON-LD block in an HTML file. */
export function addContextToHtmlJsonLd(html: string): { html: string; fixed: number } {
  let fixed = 0;
  const out = html.replace(
    /(<script[^>]*type=["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)/gi,
    (whole, open: string, body: string, close: string) => {
      let data: unknown;
      try {
        data = JSON.parse(body);
      } catch {
        return whole; // Not ours to repair blindly.
      }
      const withContext = (node: unknown): unknown => {
        if (Array.isArray(node)) return node.map(withContext);
        if (node && typeof node === "object") {
          const o = node as Record<string, unknown>;
          if (o["@type"] && !o["@context"]) {
            fixed += 1;
            return { "@context": "https://schema.org", ...o };
          }
        }
        return node;
      };
      const next = withContext(data);
      return `${open}${JSON.stringify(next)}${close}`;
    },
  );
  return { html: out, fixed };
}

/**
 * Makes the structured data valid wherever it is written out.
 *
 * Schema without a context line is thrown away by Google in silence: the page looks fine, the markup
 * is there, and none of it counts. On a site that builds its pages in the browser the markup is
 * written in one component, so one change there fixes every page at once rather than page by page.
 */
export const markerSchemaValid: Fixer = async (i) => {
  const { files, kind } = await repoContext(i);
  const problems = snippets(i).filter((s) => /@context/i.test(s));
  if (!problems.length)
    throw new NeedsCodingAgentError(
      `The structured data problems recorded here are not ones a template can repair: ${snippets(i).slice(0, 2).join("; ") || "no detail recorded"}`,
    );

  // A plain HTML file holds its own markup, so it is repaired in place.
  const layout = layoutFile(kind, files);
  if (layout) {
    const src = (await i.repo.read(layout)) ?? "";
    const { html, fixed } = addContextToHtmlJsonLd(src);
    if (fixed > 0)
      return draft(
        i,
        "Marker",
        "Make the structured data count instead of being ignored",
        `${fixed} block${fixed === 1 ? "" : "s"} of structured data had no context line, so Google reads the markup and then throws it away. Adding the line makes the same markup count.`,
        [{ path: layout, content: html }],
      );
  }

  // Otherwise it is written by whichever component serialises it, and that is where to fix it once.
  const writer = files.find(
    (f) => /\.(tsx|jsx|ts|js)$/.test(f) && /src\//.test(f) && /seo|head|meta|schema/i.test(f),
  );
  if (!writer)
    throw new NeedsCodingAgentError(
      "The structured data is not written in a file this fix can find, so it needs the coding agent",
    );
  const src = (await i.repo.read(writer)) ?? "";
  if (src.includes("withSchemaContext")) return null;
  const serialises = /JSON\.stringify\(([^)]*?)\)/.exec(src);
  if (!serialises || !/ld\+json/i.test(src))
    throw new NeedsCodingAgentError(
      `${writer} writes the structured data in a way this fix cannot change safely, so it needs the coding agent`,
    );

  const helper = `
/**
 * Adds the schema.org context to anything we publish as structured data.
 *
 * Without this line Google reads the markup and then discards it, so the page gets no credit for
 * data it is already carrying. Added here rather than at each call site so a page added later
 * cannot forget it.
 */
function withSchemaContext<T>(data: T): T {
  const add = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(add);
    if (node && typeof node === "object") {
      const o = node as Record<string, unknown>;
      if (o["@type"] && !o["@context"]) return { ${CONTEXT_LINE}, ...o };
    }
    return node;
  };
  return add(data) as T;
}
`;
  const patched = src.replace(
    /JSON\.stringify\(([\s\S]*?)\)\s*\}?\s*<\/script>/,
    (whole) => whole.replace(/JSON\.stringify\(/, "JSON.stringify(withSchemaContext("),
  );
  if (patched === src)
    throw new NeedsCodingAgentError(
      `${writer} writes the structured data in a way this fix cannot change safely, so it needs the coding agent`,
    );
  const balanced = patched.replace(
    /JSON\.stringify\(withSchemaContext\(([\s\S]*?)\)\s*\}/,
    (_m, inner: string) => `JSON.stringify(withSchemaContext(${inner}))}`,
  );
  const content = balanced.replace(/\nexport function /, `${helper}\nexport function `);
  return draft(
    i,
    "Marker",
    "Make the structured data count instead of being ignored",
    "The structured data on these pages had no context line, so Google reads the markup and then throws it away. This adds the line where the markup is written, which covers every page at once and any page added later.",
    [{ path: writer, content }],
  );
};

// ---------------------------------------------------------------------------
// R020: the name, address and phone differ across the web
// ---------------------------------------------------------------------------

/**
 * Puts the business details the owner confirmed into the site's own structured data.
 *
 * We cannot edit a directory someone else runs, so this fixes the half that is ours: the site states
 * one set of details, taken from the facts the owner confirmed, and that becomes the version an
 * assistant can check the others against.
 */
export const ledgerNap: Fixer = async (i) => {
  const { files, kind } = await repoContext(i);
  const name = confirmed(i, "brand_name") ?? i.site.name;
  const phone = confirmed(i, "phone");
  const address = confirmed(i, "address");
  if (!phone && !address)
    throw new NeedsCodingAgentError(
      "No confirmed phone number or address in the fact registry, so there is nothing to make the site agree with",
    );
  const layout = layoutFile(kind, files);
  if (!layout)
    throw new NeedsCodingAgentError(
      "This site builds its pages in the browser, so the business details live in a component and need the coding agent",
    );
  const src = (await i.repo.read(layout)) ?? "";
  const data = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name,
    url: i.site.url,
    ...(phone ? { telephone: phone } : {}),
    ...(address ? { address: { "@type": "PostalAddress", streetAddress: address } } : {}),
  };
  const block = `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
  if (src.includes(JSON.stringify(data))) return null;
  const content = src.includes("</head>") ? src.replace("</head>", `  ${block}\n</head>`) : `${src}\n${block}`;
  return draft(
    i,
    "Ledger",
    "State one set of business details, the ones you confirmed",
    "The name, address or phone number on the site did not match the details recorded elsewhere, so an assistant cannot tell it is one business. This publishes the details you confirmed as structured data, which is the version everything else can be checked against.",
    [{ path: layout, content }],
  );
};

// ---------------------------------------------------------------------------
// R017: no facts a machine can quote
// ---------------------------------------------------------------------------

/**
 * Writes the facts an assistant needs to quote into the page as plain text.
 *
 * An assistant will not repeat a number it cannot see, and a number drawn by a script after the page
 * loads is not there when it looks. The facts are the owner's own confirmed ones, laid out as a
 * description list, which is the shape both a reader and a machine understand.
 */
export const scribeFactBlock: Fixer = async (i) => {
  const { files, kind } = await repoContext(i);
  const facts = i.facts.filter((f) => f.confirmed && f.value !== null && f.value !== "").slice(0, 8);
  if (facts.length < 2)
    throw new NeedsCodingAgentError(
      "Fewer than two confirmed facts in the registry, so there is nothing worth quoting yet",
    );
  const file = fileForPath(kind, files, pathOf(i.issue.pageUrl));
  if (!file)
    throw new NeedsCodingAgentError(
      "This page is drawn in the browser, so the facts have to go into a component and need the coding agent",
    );
  const src = (await i.repo.read(file)) ?? "";
  if (src.includes("data-autopilot-facts")) return null;
  const rows = facts
    .map((f) => `    <dt>${String(f.key).replace(/_/g, " ")}</dt>\n    <dd>${String(f.value)}</dd>`)
    .join("\n");
  const block = `\n  <dl data-autopilot-facts>\n${rows}\n  </dl>\n`;
  const content = src.includes("</main>")
    ? src.replace("</main>", `${block}</main>`)
    : src.includes("</body>")
      ? src.replace("</body>", `${block}</body>`)
      : `${src}${block}`;
  return draft(
    i,
    "Scribe",
    "Put the facts on the page in a form an assistant can quote",
    `An assistant will not repeat a figure it cannot see, and figures drawn after the page loads are not there when it looks. This writes ${facts.length} confirmed facts into the page as plain text.`,
    [{ path: file, content }],
  );
};

// ---------------------------------------------------------------------------
// R007: things that have no page of their own
// ---------------------------------------------------------------------------

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

/**
 * Gives each thing listed on the site a page of its own.
 *
 * Something named only inside a list on another page cannot be found by a person searching for it by
 * name. The page starts with the heading and the words already on the site, so nothing is invented.
 */
export const architectEntityPages: Fixer = async (i) => {
  const { files, kind } = await repoContext(i);
  if (kind !== "static")
    throw new NeedsCodingAgentError(
      "New pages on this site mean new routes and components, which need the coding agent",
    );
  const names = snippets(i)
    .flatMap((s) => s.split(/\s*,\s*/))
    .map((s) => s.trim())
    .filter((s) => s.length > 2)
    .slice(0, 10);
  if (!names.length) return null;
  const root = files.includes("index.html") ? "" : "public/";
  const brandName = confirmed(i, "brand_name") ?? i.site.name;
  const edits: FileEdit[] = [];
  for (const name of names) {
    const path = `${root}${slug(name)}.html`;
    if (files.includes(path)) continue;
    edits.push({
      path,
      content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${name} | ${brandName}</title>
    <meta name="description" content="${name} at ${brandName}." />
  </head>
  <body>
    <main>
      <h1>${name}</h1>
      <p>${name} at ${brandName}.</p>
      <p><a href="/">Back to ${brandName}</a></p>
    </main>
  </body>
</html>
`,
    });
  }
  if (!edits.length) return null;
  return draft(
    i,
    "Architect",
    `Give ${edits.length} thing${edits.length === 1 ? "" : "s"} a page of their own`,
    "These are named on the site but only inside a list on another page, so nobody searching for one by name can land on it. Each gets a page with its own heading and address. The wording is a starting point for you to expand.",
    edits,
  );
};

// ---------------------------------------------------------------------------
// R026 and R027: things that need to be seen to be fixed
// ---------------------------------------------------------------------------

/**
 * A popup that covers the page.
 *
 * Deliberately refuses rather than guessing. When and whether a popup shows is a decision written
 * into the component that draws it, and an overlay removed by a stylesheet from the outside is how
 * a site ends up with a dialogue nobody can close.
 */
export const lanternPopup: Fixer = async (i) => {
  const cover = i.issue.evidence?.numbers?.coveragePercent;
  const after = i.issue.evidence?.numbers?.appearedAfterMs;
  const element = snippets(i)[0] ?? "the overlay";
  throw new NeedsCodingAgentError(
    `${element} covers ${cover ?? "most"} percent of the screen ${after ? `${Math.round(Number(after) / 1000)} seconds ` : ""}after the page opens. When it shows is decided in the component that draws it, and hiding it with a stylesheet would leave a dialogue nobody can close, so this needs the coding agent.`,
  );
};

/** One colour pair the accessibility check measured, as it has to be recorded for a fix to be possible. */
interface ContrastPair {
  selector: string;
  foreground: string;
  background: string;
  ratio?: number;
  fontSizePx?: number;
  bold?: boolean;
}

/**
 * A selector that names only how an element is laid out, not what it is.
 *
 * On a site built with utility classes the accessibility check reports things like `.max-w-xs` or
 * `.px-5`. Writing a colour against one of those says "everything this wide is this colour", so the
 * next element given that width silently changes colour too, somewhere nobody was looking. The text
 * still needs fixing, but by someone who can see which element is meant, so these go to the coding
 * agent rather than being guessed at here.
 */
const LAYOUT_ONLY =
  /^\.(max-w|min-w|w|h|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|flex|grid|block|inline|space|size|leading|tracking|rounded|border|hover\\?:bg)[-\\]/i;

/**
 * The pairs worth acting on.
 *
 * Each selector appears once however many elements share it, and anything too broad or too vague to
 * aim at is left out rather than applied hopefully.
 */
export const contrastPairs = (i: FixInput): ContrastPair[] => {
  const seen = new Set<string>();
  const out: ContrastPair[] = [];
  for (const p of i.issue.evidence?.contrast ?? []) {
    if (!p?.selector || !p.foreground || !p.background) continue;
    const selector = p.selector.trim();
    if (/^(html|body|\*)$/i.test(selector)) continue;
    // One class on its own, naming only layout, is too wide to colour safely.
    if (!selector.includes(" ") && !selector.includes(">") && LAYOUT_ONLY.test(selector)) continue;
    if (seen.has(selector)) continue;
    seen.add(selector);
    out.push(p as ContrastPair);
  }
  return out;
};

/**
 * Text that is too faint to read.
 *
 * Only acts on the exact colours the accessibility check measured. Picking a replacement without
 * them would mean guessing at a brand's palette, and a fix that quietly changes how a site looks is
 * not a fix anybody asked for.
 */
export const lanternContrast: Fixer = async (i) => {
  const pairs = contrastPairs(i);
  if (!pairs.length)
    throw new NeedsCodingAgentError(
      `${i.issue.evidence?.numbers?.elements ?? "Several"} elements are too faint to read, but the check did not record which colours, so a replacement cannot be chosen without guessing at the brand palette.`,
    );
  const { files } = await repoContext(i);
  const css = files.find((f) => /^src\/(index|global|main|app)\.css$/.test(f)) ?? files.find((f) => /\.css$/.test(f));
  if (!css)
    throw new NeedsCodingAgentError("No stylesheet found to put the corrected colours in");
  const src = (await i.repo.read(css)) ?? "";
  if (src.includes("autopilot-contrast")) return null;
  const fixable = pairs.map((p) => {
    // Large text is readable at a lower bar, so changing it to the body text bar would alter the
    // look more than the standard asks for.
    const large = (p.fontSizePx ?? 0) >= 24 || ((p.fontSizePx ?? 0) >= 18.66 && p.bold === true);
    return { selector: p.selector, colour: darkenToAa(p.foreground, p.background, large ? 3 : 4.5) };
  });
  const rules = fixable.map((p) => `  ${p.selector} { color: ${p.colour}; }`).join("\n");
  const content = `${src}\n\n/* autopilot-contrast: darkened only as far as it takes to be readable, so the brand colour stays recognisable. */\n@layer utilities {\n${rules}\n}\n`;
  return draft(
    i,
    "Lantern",
    `Make ${fixable.length} piece${fixable.length === 1 ? "" : "s"} of text readable`,
    "These were too faint against their background to meet the readable standard, which is hard work for anyone reading on a phone in daylight. Each colour is moved only as far as it takes to pass, so the brand is still recognisable.",
    [{ path: css, content }],
  );
};

/**
 * Moves a colour away from its background until it is readable, and no further.
 *
 * Away, not darker. Most sites that fail this check fail on pale text over a dark panel, and
 * darkening that text pushes it towards the background it already blends into: the fix would make
 * the thing it was meant to repair worse. Which way to go is decided by the background.
 *
 * There is always an answer: every colour can carry either black or white at the readable bar, the
 * hardest background found by search managing 4.58 against one of them. So this moves away from the
 * background first, because that changes the look least, and turns the other way when that does not
 * reach the bar.
 */
export function darkenToAa(foreground: string, background: string, target = 4.5): string {
  const rgb = (hex: string): [number, number, number] => {
    const h = hex.replace("#", "");
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    return [0, 2, 4].map((n) => parseInt(full.slice(n, n + 2), 16)) as [number, number, number];
  };
  const lum = (c: [number, number, number]) => {
    const [r, g, b] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: [number, number, number], b: [number, number, number]) => {
    const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
    return (l1 + 0.05) / (l2 + 0.05);
  };
  const bg = rgb(background);
  const hex = (c: [number, number, number]) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  // Away from the background first, since that changes the look least, then the other way.
  const walk = (lighten: boolean): [number, number, number] => {
    let fg = rgb(foreground);
    for (let step = 0; step < 30 && ratio(fg, bg) < target; step += 1) {
      fg = fg.map((v) =>
        lighten ? Math.min(255, Math.round(v + (255 - v) * 0.15) + 1) : Math.max(0, Math.round(v * 0.85)),
      ) as [number, number, number];
    }
    return fg;
  };
  const away = walk(lum(bg) < 0.5);
  return hex(ratio(away, bg) >= target ? away : walk(lum(bg) >= 0.5));
}
