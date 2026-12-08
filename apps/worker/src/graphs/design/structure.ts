// Reading what a site is actually made of.
//
// This is the record every tab, every section card and every question in the briefing flow is built
// from. Nothing here knows what trade the client is in: it reads headings, landmarks and the shape of
// what is on the page, so a florist and a law firm produce different sections from the same code.
//
// The part worth getting right is the naming. A client should never be shown a class name. A band is
// named after its own heading where it has one, then its landmark role or label, then the shape of
// what is inside it, and only as a last resort by its position on the page.

import type { PageSection, PageStructure } from "@autopilot/core";
import type { JobContext } from "../../runtime/context";
import { sharedChromiumForDesign } from "./browser";

/**
 * Reads one page into bands.
 *
 * Written as a browser script because the shape of a band, whether it is a repeated grid or a single
 * picture beside words, can only be seen once the page has laid itself out.
 */
const READ_STRUCTURE = `(() => {
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim();

  // A band is a top level child of main, or of body when a page has no main landmark.
  //
  // Modern sites wrap everything in one tall container, often several deep, so the first level
  // usually holds a single child and nothing useful. Descending through those wrappers is what turns
  // one enormous block into the bands a person would actually point at.
  const substantial = (el) => {
    const r = el.getBoundingClientRect();
    return r.height > 40 && (clean(el.textContent).length > 0 || el.querySelectorAll("img, svg, video").length > 0);
  };
  let root = document.querySelector("main") || document.body;
  let candidates = Array.from(root.children).filter(substantial);
  let depth = 0;
  while (candidates.length < 2 && depth < 6) {
    const only = candidates[0] || Array.from(root.children)[0];
    if (!only || !only.children || only.children.length === 0) break;
    root = only;
    candidates = Array.from(root.children).filter(substantial);
    depth += 1;
  }

  // Still one block: split on the page's own headings, climbing from each heading to an ancestor big
  // enough to be a band, so a band carries its pictures and not only its words.
  const bands = candidates.length >= 2 ? candidates : (() => {
    const out = [];
    for (const h of Array.from(root.querySelectorAll("h1, h2"))) {
      let el = h.parentElement;
      while (el && el !== root && el.getBoundingClientRect().height < 240) el = el.parentElement;
      const band = el && el !== root ? el : h.closest("section, article, div");
      if (band && !out.includes(band) && !out.some((o) => o.contains(band))) out.push(band);
    }
    return out.length ? out : candidates;
  })();

  // A picture is not always an img tag. Plenty of sites paint their best photography as a CSS
  // background, and reading only img tags reported pages full of photographs as having none.
  const picturesIn = (el) => {
    const out = [];
    for (const img of Array.from(el.querySelectorAll("img"))) {
      const src = img.currentSrc || img.src;
      if (src && !src.startsWith("data:")) out.push({ src, alt: img.getAttribute("alt") || "",
        width: img.naturalWidth || null, height: img.naturalHeight || null, bytes: null });
    }
    for (const node of [el].concat(Array.from(el.querySelectorAll("*"))).slice(0, 200)) {
      const bg = getComputedStyle(node).backgroundImage;
      if (!bg || bg === "none") continue;
      // Everything between the brackets, with any quotes trimmed afterwards. Written without a
      // quote character in the pattern, because this whole script lives inside a template literal.
      const open = bg.indexOf("url(");
      if (open === -1) continue;
      const raw = bg.slice(open + 4, bg.indexOf(")", open)).replace(/^['"]|['"]$/g, "");
      if (!raw || raw.startsWith("data:")) continue;
      const r = node.getBoundingClientRect();
      // Only backgrounds big enough to be the picture, not a texture or an icon.
      if (r.width < 120 || r.height < 120) continue;
      out.push({ src: new URL(raw, location.href).href, alt: "",
        width: Math.round(r.width), height: Math.round(r.height), bytes: null });
    }
    const seen = new Set();
    return out.filter((i) => (seen.has(i.src) ? false : (seen.add(i.src), true))).slice(0, 12);
  };

  const shapeOf = (el) => {
    const images = picturesIn(el);
    const links = el.querySelectorAll("a");
    const items = el.querySelectorAll("li");
    const inputs = el.querySelectorAll("input, textarea, select");
    const children = Array.from(el.children);
    // A repeated grid: several children that look alike.
    const classes = children.map((c) => String(c.className || "")).filter(Boolean);
    const repeated = classes.length >= 3 && new Set(classes).size <= Math.ceil(classes.length / 2);

    if (inputs.length >= 2) return { shape: "a form", slots: 0 };
    if (repeated && images.length >= 3) return { shape: "a grid of pictures", slots: images.length };
    if (repeated) return { shape: "a row of repeated cards", slots: images.length };
    if (images.length >= 5 && links.length >= 5) return { shape: "a row of logos", slots: images.length };
    if (images.length === 1 && clean(el.textContent).length > 80)
      return { shape: "a picture with words beside it", slots: 1 };
    if (images.length > 1) return { shape: "a set of pictures", slots: images.length };
    if (items.length >= 3) return { shape: "a list", slots: 0 };
    if (images.length === 1) return { shape: "a single picture", slots: 1 };
    // A band of words alone can still carry a picture, and a client who wants one should be offered
    // a slot rather than having to notice that no slot exists.
    return { shape: "a block of words", slots: clean(el.textContent).length > 120 ? 1 : 0 };
  };

  return bands.map((el, index) => {
    const headings = Array.from(el.querySelectorAll("h1, h2, h3"))
      .map((h) => clean(h.textContent))
      .filter(Boolean);
    const label = el.getAttribute("aria-label") || "";
    const role = el.getAttribute("role") || el.tagName.toLowerCase();
    const { shape, slots } = shapeOf(el);

    let name = "", namedFrom = "position";
    if (headings[0] && headings[0].length <= 60) { name = headings[0]; namedFrom = "heading"; }
    else if (label) { name = label; namedFrom = "label"; }
    else if (role === "nav" || el.tagName === "NAV") { name = "the menu"; namedFrom = "label"; }
    else if (role === "footer" || el.tagName === "FOOTER") { name = "the footer"; namedFrom = "label"; }
    else if (index === 0) { name = "the opening banner"; namedFrom = "shape"; }
    else { name = shape; namedFrom = "shape"; }

    // A selector that can find this band again without showing anybody a class name.
    const selector = el.id
      ? "#" + el.id
      : (root === document.body ? "body" : "main") + " > :nth-child(" + (Array.from(root.children).indexOf(el) + 1) + ")";

    return {
      key: "s" + (index + 1),
      name,
      namedFrom,
      selector,
      order: index + 1,
      text: clean(el.textContent).slice(0, 1200),
      headings: headings.slice(0, 6),
      images: picturesIn(el),
      hasMotion: Boolean(
        el.querySelector("[style*=animation], [class*=animate], [data-animate]") ||
        Array.from(el.querySelectorAll("*")).slice(0, 80).some((c) => {
          const s = getComputedStyle(c);
          return (s.animationName && s.animationName !== "none") || (s.transitionDuration && s.transitionDuration !== "0s");
        }),
      ),
      imageSlots: slots,
    };
  });
})()`;

/** The pages in the site's own navigation, in the order a visitor meets them. */
const READ_NAV = `(() => {
  const nav = document.querySelector("nav") || document.querySelector("header");
  if (!nav) return [];
  const seen = new Set();
  return Array.from(nav.querySelectorAll("a[href]"))
    .map((a) => a.getAttribute("href") || "")
    .filter((href) => href && !href.startsWith("#") && !href.startsWith("mailto:") && !href.startsWith("tel:"))
    .map((href) => { try { return new URL(href, location.href); } catch { return null; } })
    .filter((u) => u && u.host === location.host)
    .map((u) => u.pathname.replace(/\\/$/, "") || "/")
    .filter((p) => (seen.has(p) ? false : (seen.add(p), true)))
    .slice(0, 25);
})()`;

/** Guesses the page type from the Design Brain's own list, by name, never by a hard coded branch. */
export const guessPageType = (
  path: string,
  title: string | null,
  pageTypes: { id: string; name: string }[],
): string | null => {
  const haystack = `${path} ${title ?? ""}`.toLowerCase().replace(/[^a-z]+/g, " ");
  if (path === "/") return pageTypes.find((p) => p.id === "home")?.id ?? null;

  let best: { id: string; score: number } | null = null;
  for (const type of pageTypes) {
    // Match on the words of the type's own name, so the list drives this and not the code.
    const words = type.name.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3);
    const score = words.filter((w) => haystack.includes(w)).length;
    // The id often matches a url segment directly, for example a projects page.
    const idWords = type.id.split("_").filter((w) => w.length > 3);
    const idScore = idWords.filter((w) => haystack.includes(w)).length;
    const total = score + idScore;
    if (total > 0 && (!best || total > best.score)) best = { id: type.id, score: total };
  }
  return best?.id ?? null;
};

/** How heavy each picture is, so the brief can warn about speed before anything is built. */
const weighImages = async (sections: PageSection[]): Promise<void> => {
  const urls = [...new Set(sections.flatMap((s) => s.images.map((i) => i.src)))].slice(0, 40);
  const sizes = new Map<string, number>();
  await Promise.all(
    urls.map(async (url) => {
      try {
        const res = await fetch(url, { method: "HEAD" });
        const length = Number(res.headers.get("content-length") ?? 0);
        if (length > 0) sizes.set(url, length);
      } catch {
        // A picture we cannot weigh is left unknown rather than guessed at.
      }
    }),
  );
  for (const section of sections)
    for (const image of section.images) image.bytes = sizes.get(image.src) ?? null;
};

export const readPageStructure = async (
  url: string,
  pageTypes: { id: string; name: string }[],
): Promise<{ page: PageStructure; nav: string[] }> => {
  const browser = await sharedChromiumForDesign();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    // Pictures below the fold load only when somebody scrolls to them, so the page is scrolled right
    // through before it is read. Without this a page of photographs reports as having none.
    await page.evaluate(
      `new Promise((done) => {
         let y = 0;
         const step = () => {
           y += window.innerHeight;
           window.scrollTo(0, y);
           if (y < document.body.scrollHeight && y < 30000) setTimeout(step, 120);
           else { window.scrollTo(0, 0); setTimeout(done, 400); }
         };
         step();
       })`,
    );
    await page.waitForTimeout(800);
    const title = await page.title();
    const sections = (await page.evaluate(READ_STRUCTURE)) as PageSection[];
    const nav = (await page.evaluate(READ_NAV)) as string[];
    const path = new URL(url).pathname.replace(/\/$/, "") || "/";
    await weighImages(sections);
    return {
      page: {
        url,
        path,
        title: title || null,
        pageType: guessPageType(path, title, pageTypes),
        navOrder: 999,
        sections,
        crawledAt: new Date().toISOString(),
      },
      nav,
    };
  } finally {
    await context.close();
  }
};

/** How many pages one scan will read, so a large site cannot run away with the time or the memory. */
const MAX_PAGES = 12;

export const structureGraph = async (ctx: JobContext): Promise<Record<string, unknown>> => {
  const { db, site, emitter: e, msg } = ctx;
  if (!site) throw new Error("reading a site's structure needs a site");
  const input = (msg.input ?? {}) as { paths?: string[] };

  await e?.status("Wayfinder", "working", "Reading what your site is made of.");

  const { data: typeRows } = await db.from("design_page_types").select("id, name");
  const pageTypes = (typeRows ?? []) as { id: string; name: string }[];

  // Start at the home page, then follow the site's own navigation. One page at a time, because the
  // worker shares a single browser and open pages are what hold memory.
  const first = await readPageStructure(site.url, pageTypes);
  const navPaths = input.paths?.length ? input.paths : first.nav;
  const ordered = ["/", ...navPaths.filter((p) => p !== "/")].slice(0, MAX_PAGES);

  const pages: PageStructure[] = [{ ...first.page, navOrder: 0 }];
  for (const [index, path] of ordered.slice(1).entries()) {
    try {
      const next = await readPageStructure(new URL(path, site.url).toString(), pageTypes);
      pages.push({ ...next.page, navOrder: index + 1 });
    } catch {
      // A page that will not load is skipped rather than failing the whole scan.
    }
  }

  for (const page of pages) {
    // The previous crawl is kept for exactly one generation, so a change can be shown as a difference.
    const { data: existing } = await db
      .from("site_structure")
      .select("sections, crawled_at")
      .eq("site_id", site.id)
      .eq("path", page.path)
      .maybeSingle();

    const { error } = await db.from("site_structure").upsert(
      {
        site_id: site.id,
        url: page.url,
        path: page.path,
        title: page.title,
        page_type: page.pageType,
        nav_order: page.navOrder,
        sections: page.sections,
        crawled_at: page.crawledAt,
        previous: existing ? { sections: existing.sections, crawled_at: existing.crawled_at } : null,
      },
      { onConflict: "site_id,path" },
    );
    if (error) throw new Error(`could not record the structure of ${page.path}: ${error.message}`);
  }

  // Every picture already on the site becomes available to the brief, so a client can reuse their own
  // photography rather than being pushed towards generating something new.
  const existingImages = pages.flatMap((p) =>
    p.sections.flatMap((s) =>
      s.images.map((i) => ({
        site_id: site.id,
        source: "existing" as const,
        external_url: i.src,
        alt: i.alt,
        width: i.width,
        height: i.height,
        bytes: i.bytes,
      })),
    ),
  );
  const unique = [...new Map(existingImages.map((i) => [i.external_url, i])).values()];
  if (unique.length > 0) {
    const { data: already } = await db
      .from("site_assets")
      .select("external_url")
      .eq("site_id", site.id)
      .eq("source", "existing");
    const known = new Set((already ?? []).map((a) => a.external_url));
    const fresh = unique.filter((i) => !known.has(i.external_url));
    if (fresh.length > 0) await db.from("site_assets").insert(fresh);
  }

  const sectionCount = pages.reduce((n, p) => n + p.sections.length, 0);
  await e?.emit(
    "Wayfinder",
    "finding",
    `I read ${pages.length} ${pages.length === 1 ? "page" : "pages"} of your site, ${sectionCount} sections in all.`,
  );

  return {
    pages: pages.length,
    sections: sectionCount,
    images: unique.length,
    paths: pages.map((p) => p.path),
  };
};
