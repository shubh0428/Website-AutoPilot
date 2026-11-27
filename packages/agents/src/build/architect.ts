// Architect (spec section 6, C02 programmatic pages, R007): one page per project, product or location,
// built only from the client's own confirmed data. Thin pages (fewer than 3 facts of their own) and near
// copies of existing pages (word 5-shingle Jaccard above 0.8) are blocked and reported instead of built.
import type { Fact } from "@autopilot/core";
import { stripDashes } from "@autopilot/core";
import { esc, jaccard, mainText, shingles, slugify, type RepoPage } from "./common";

export const ENTITY_KEYS = [
  "projects",
  "products",
  "locations",
  "properties",
  "listings",
  "developers",
  "services",
  "areas",
] as const;
const PLACE_GROUPS: Record<string, true> = { projects: true, locations: true, properties: true, areas: true };
/** Fields that name the entity or hold its long text; they are not facts in the table. */
const NAME_FIELDS: Record<string, true> = {
  name: true,
  title: true,
  slug: true,
  url: true,
  id: true,
  image: true,
  images: true,
  image_url: true,
  description: true,
  summary: true,
  about: true,
};
const TEXT_FIELDS = ["description", "summary", "about"];
/** Never put personal or secret looking columns on a page, even from a content table. */
const SENSITIVE_RE =
  /(email|e_mail|phone|mobile|password|passwd|token|secret|api_key|user_id|owner_id|lead|customer|payment|card|iban|ip_address)/i;

export const MIN_UNIQUE_FACTS = 3;
export const MAX_SIMILARITY = 0.8;

export interface Entity {
  group: string;
  name: string;
  slug: string;
  /** Label and value pairs, in the client's own order. */
  facts: [string, string][];
  /** The entity's own description, if the client gave one. */
  text: string | null;
  price: string | null;
}

const label = (key: string) => {
  const s = key.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function valueText(v: unknown): string | null {
  if (typeof v === "string") return v.trim() || null;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v) && v.length && v.every((x) => typeof x === "string" || typeof x === "number"))
    return v.join(", ");
  return null;
}

function entityFromObject(
  group: string,
  o: Record<string, unknown>,
  exclude: Set<string> = new Set(),
): Entity | null {
  const name = valueText(o.name) ?? valueText(o.title);
  if (!name) return null;
  const facts: [string, string][] = [];
  for (const [k, v] of Object.entries(o)) {
    if (NAME_FIELDS[k.toLowerCase()] || exclude.has(k) || SENSITIVE_RE.test(k)) continue;
    const t = valueText(v);
    if (t) facts.push([label(k), stripDashes(t)]);
  }
  const text = TEXT_FIELDS.map((k) => valueText(o[k])).find((t) => t) ?? null;
  const price = facts.find(([l]) => /^price/i.test(l))?.[1] ?? null;
  return {
    group,
    name: stripDashes(name),
    slug: slugify(valueText(o.slug) ?? name),
    facts,
    text: text ? stripDashes(text) : null,
    price,
  };
}

/** Entities from confirmed facts holding lists (projects, products, locations and so on). */
export function entitiesFromFacts(facts: Fact[]): Entity[] {
  const out: Entity[] = [];
  for (const f of facts) {
    const group = f.key.toLowerCase();
    if (!f.confirmed || !(ENTITY_KEYS as readonly string[]).includes(group) || !Array.isArray(f.value))
      continue;
    for (const item of f.value) {
      const e =
        typeof item === "string"
          ? item.trim()
            ? {
                group,
                name: stripDashes(item.trim()),
                slug: slugify(item),
                facts: [],
                text: null,
                price: null,
              }
            : null
          : item && typeof item === "object"
            ? entityFromObject(group, item as Record<string, unknown>)
            : null;
      if (e && e.slug && !out.some((x) => x.group === e.group && x.slug === e.slug)) out.push(e);
    }
  }
  return out;
}

/** An entity from one row of a confirmed content table (T03). The key, publish flag and timestamps are not facts. */
export function entityFromRow(
  table: string,
  row: Record<string, unknown>,
  cfg: { key: string; publishColumn: string; slugColumn?: string },
): Entity | null {
  const group = table.split(".").pop()!.toLowerCase();
  const exclude = new Set([
    cfg.key,
    cfg.publishColumn,
    ...(cfg.slugColumn ? [cfg.slugColumn] : []),
    "created_at",
    "updated_at",
    "published_at",
  ]);
  const e = entityFromObject(group, row, exclude);
  if (e && cfg.slugColumn && valueText(row[cfg.slugColumn])) e.slug = slugify(String(row[cfg.slugColumn]));
  return e;
}

/** Facts no sibling shares with the same value: copies of the same data do not make a page unique. */
export function uniqueFacts(e: Entity, siblings: Entity[]): [string, string][] {
  const others = siblings.filter((s) => s !== e && s.group === e.group);
  return e.facts.filter(
    ([l, v]) =>
      !others.some((o) => o.facts.some(([ol, ov]) => ol === l && ov.toLowerCase() === v.toLowerCase())),
  );
}

export const schemaTypeFor = (group: string) =>
  PLACE_GROUPS[group] ? "Place" : group === "services" ? "Service" : "Product";

const singular = (group: string) =>
  group.endsWith("ies") ? `${group.slice(0, -3)}y` : group.replace(/s$/, "");

function fit(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(" ");
  return `${cut.slice(0, at > max / 2 ? at : max).replace(/[,;:.\s]+$/, "")}.`;
}

export function entityTitle(e: Entity, brand: string): string {
  const base = `${e.name} | ${brand}`;
  if (base.length >= 30) return fit(base, 60);
  return fit(`${e.name}, ${singular(e.group)} by ${brand}`, 60);
}

export function entityDescription(e: Entity, brand: string): string {
  const facts = e.facts
    .slice(0, 3)
    .map(([l, v]) => `${l.toLowerCase()} ${v}`)
    .join(", ");
  let d = facts ? `${e.name}: ${facts}.` : `${e.name}.`;
  if (d.length < 70) d = `${d} See the details from ${brand}.`;
  if (d.length < 70) d = `${d} Read the key facts and how to get in touch.`;
  return fit(d, 155);
}

/** Header, footer, stylesheets and language from the site's own home page, so new pages look like the site. */
export interface PageShell {
  lang: string;
  head: string;
  header: string;
  footer: string;
}

export function shellFrom(indexHtml: string | null, fallbackLang = "en"): PageShell {
  const html = indexHtml ?? "";
  return {
    lang: html.match(/<html[^>]*\blang=["']([^"']+)["']/i)?.[1] ?? fallbackLang,
    head: (html.match(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi) ?? []).join("\n"),
    header: html.match(/<header[\s\S]*?<\/header>/i)?.[0] ?? "",
    footer: html.match(/<footer[\s\S]*?<\/footer>/i)?.[0] ?? "",
  };
}

/** A complete static page in the site's shell. `body` is the inside of <main>. */
export function renderPage(o: {
  shell: PageShell;
  title: string;
  description: string;
  path: string;
  jsonld: object[];
  body: string;
}): string {
  return `<!doctype html>
<html lang="${esc(o.shell.lang)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(o.title)}</title>
    <meta name="description" content="${esc(o.description)}" />
    <link rel="canonical" href="${esc(o.path)}" />
${o.shell.head ? `${o.shell.head}\n` : ""}${o.jsonld.map((j) => `    <script type="application/ld+json">${JSON.stringify(j).replace(/</g, "\\u003c")}</script>`).join("\n")}
  </head>
  <body>
${o.shell.header}
    <main>
${o.body}
    </main>
${o.shell.footer}
  </body>
</html>
`;
}

export interface EntityPageInput {
  entity: Entity;
  brand: string;
  origin: string;
  path: string;
  parent: { path: string; label: string };
  shell: PageShell;
}

export function entityJsonLd(i: EntityPageInput, description: string): object[] {
  const e = i.entity;
  const type = schemaTypeFor(e.group);
  const thing: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": type,
    name: e.name,
    description,
    url: i.origin + i.path,
    additionalProperty: e.facts.map(([name, value]) => ({ "@type": "PropertyValue", name, value })),
  };
  if (type === "Product") {
    thing.brand = { "@type": "Brand", name: i.brand };
    if (e.price) thing.offers = { "@type": "Offer", price: e.price, url: i.origin + i.path };
  } else if (type === "Service") {
    thing.provider = { "@type": "Organization", name: i.brand };
  }
  const crumbs = [
    { name: "Home", path: "/" },
    ...(i.parent.path !== "/" ? [{ name: i.parent.label, path: i.parent.path }] : []),
    { name: e.name, path: i.path },
  ];
  const breadcrumb = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, n) => ({
      "@type": "ListItem",
      position: n + 1,
      name: c.name,
      item: i.origin + c.path,
    })),
  };
  return [thing, breadcrumb];
}

/** The inside of <main>. Database sites render their own H1 from the row title, so it can be left out. */
export function entityBodyHtml(i: EntityPageInput, withHeading = true): string {
  const e = i.entity;
  const crumbs = [
    `<a href="/">Home</a>`,
    ...(i.parent.path !== "/" ? [`<a href="${esc(i.parent.path)}">${esc(i.parent.label)}</a>`] : []),
    `<span>${esc(e.name)}</span>`,
  ];
  const rows = e.facts
    .map(([l, v]) => `          <tr><th scope="row">${esc(l)}</th><td>${esc(v)}</td></tr>`)
    .join("\n");
  return [
    `      <nav aria-label="Breadcrumb">${crumbs.join(" / ")}</nav>`,
    withHeading ? `      <h1>${esc(e.name)}</h1>` : "",
    e.text ? `      <p>${esc(e.text)}</p>` : "",
    e.facts.length
      ? `      <table>\n        <caption>Key facts about ${esc(e.name)}</caption>\n        <tbody>\n${rows}\n        </tbody>\n      </table>`
      : "",
    `      <p><a href="${esc(i.parent.path)}">Back to ${esc(i.parent.path === "/" ? "the home page" : i.parent.label.toLowerCase())}</a></p>`,
  ]
    .filter(Boolean)
    .join("\n");
}

export function entityPageHtml(i: EntityPageInput): string {
  const description = entityDescription(i.entity, i.brand);
  return renderPage({
    shell: i.shell,
    title: entityTitle(i.entity, i.brand),
    description,
    path: i.path,
    jsonld: entityJsonLd(i, description),
    body: entityBodyHtml(i),
  });
}

export interface PlannedPage {
  entity: Entity;
  file: string;
  path: string;
  html: string;
}

export interface BlockedEntity {
  entity: Entity;
  reasonPlain: string;
  uniqueFacts: number;
  similarTo?: string;
  similarity?: number;
}

/** Blocks an entity with fewer than 3 facts of its own; null when it has enough. */
export function thinEntity(entity: Entity, siblings: Entity[], hint: string): BlockedEntity | null {
  const own = uniqueFacts(entity, siblings).length;
  if (own >= MIN_UNIQUE_FACTS) return null;
  const count = own === 0 ? "no facts" : own === 1 ? "only 1 fact" : `only ${own} facts`;
  return {
    entity,
    uniqueFacts: own,
    reasonPlain: `Architect did not build a page for ${entity.name}: it has ${count} of its own, and a page needs at least ${MIN_UNIQUE_FACTS} so it is not a thin copy. ${hint}`,
  };
}

/**
 * Decides which entity pages to build. Skips entities that already have a page, blocks thin pages
 * and near copies (of existing pages or of pages planned earlier in the same batch).
 */
export function planEntityPages(o: {
  entities: Entity[];
  existing: RepoPage[];
  files: string[];
  pub: string;
  brand: string;
  origin: string;
  shell: PageShell;
}): { pages: PlannedPage[]; blocked: BlockedEntity[]; skipped: Entity[] } {
  const pages: PlannedPage[] = [];
  const blocked: BlockedEntity[] = [];
  const skipped: Entity[] = [];
  const known = o.existing.map((p) => ({ path: p.path, sh: shingles(mainText(p.html)) }));
  for (const entity of o.entities) {
    const path = `/${entity.group}/${entity.slug}`;
    const file = `${o.pub}${entity.group}/${entity.slug}.html`;
    if (
      o.files.includes(file) ||
      o.files.includes(`${o.pub}${entity.group}/${entity.slug}/index.html`) ||
      o.existing.some((p) => p.path.toLowerCase().includes(entity.slug))
    ) {
      skipped.push(entity);
      continue;
    }
    const thin = thinEntity(entity, o.entities, "Add facts such as size, year, place or price in Facts.");
    if (thin) {
      blocked.push(thin);
      continue;
    }
    const own = uniqueFacts(entity, o.entities).length;
    const parentPage = o.existing.find((p) => p.path === `/${entity.group}`);
    const parent = parentPage
      ? { path: parentPage.path, label: label(entity.group) }
      : { path: "/", label: "Home" };
    const html = entityPageHtml({ entity, brand: o.brand, origin: o.origin, path, parent, shell: o.shell });
    const sh = shingles(mainText(html));
    let worst: { path: string; s: number } | null = null;
    for (const k of known) {
      const s = jaccard(sh, k.sh);
      if (!worst || s > worst.s) worst = { path: k.path, s };
    }
    if (worst && worst.s > MAX_SIMILARITY) {
      blocked.push({
        entity,
        uniqueFacts: own,
        similarTo: worst.path,
        similarity: Math.round(worst.s * 100) / 100,
        reasonPlain: `Architect did not build a page for ${entity.name}: it would be a near copy of ${worst.path} (${Math.round(worst.s * 100)}% of its wording is the same), which search engines treat as thin content. Give it its own description and facts.`,
      });
      continue;
    }
    known.push({ path, sh });
    pages.push({ entity, file, path, html });
  }
  return { pages, blocked, skipped };
}

/** Adds URLs to an existing sitemap, or writes a new one listing the given pages. */
export function addToSitemap(
  existing: string | null,
  urls: string[],
  allUrls: string[],
  today = new Date().toISOString().slice(0, 10),
): string {
  const entry = (u: string) =>
    `  <url><loc>${u.replace(/&/g, "&amp;")}</loc><lastmod>${today}</lastmod></url>`;
  if (existing && /<\/urlset>/i.test(existing)) {
    const fresh = urls.filter((u) => !existing.includes(`<loc>${u.replace(/&/g, "&amp;")}</loc>`));
    if (!fresh.length) return existing;
    return existing.replace(/<\/urlset>/i, `${fresh.map(entry).join("\n")}\n</urlset>`);
  }
  const all = Array.from(new Set([...allUrls, ...urls])).sort();
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${all.map(entry).join("\n")}\n</urlset>\n`;
}
