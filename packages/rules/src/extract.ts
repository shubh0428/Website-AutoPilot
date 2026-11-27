// Turns one fetched or rendered HTML document into a PageCapture (packages/core types).
// Pure and synchronous so rules can be tested from saved fixtures.
import * as cheerio from "cheerio";
import type { BotKey, ImageInfo, LinkInfo, PageCapture, VideoInfo } from "@autopilot/core";
import { countWords } from "@autopilot/core";

export interface ExtractInput {
  html: string;
  url: string;
  finalUrl?: string;
  status?: number;
  headers?: Record<string, string>;
  ua: BotKey | "human";
  mode: "raw" | "rendered";
}

const HIDDEN_TAGS = "script, style, noscript, template, svg, iframe, head, [hidden], [aria-hidden=true]";

function absolute(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

function sameSite(a: string, b: string): boolean {
  try {
    const ha = new URL(a).hostname.replace(/^www\./, "");
    const hb = new URL(b).hostname.replace(/^www\./, "");
    return ha === hb;
  } catch {
    return false;
  }
}

/** Visible text as a reader would see it: block elements separated, scripts and hidden nodes removed. */
export function visibleText(html: string): string {
  const $ = cheerio.load(html);
  $(HIDDEN_TAGS).remove();
  $("br").replaceWith("\n");
  $(
    "p, div, li, h1, h2, h3, h4, h5, h6, td, th, section, article, header, footer, nav, dt, dd, figcaption, blockquote",
  ).each((_, el) => {
    $(el).append("\n");
  });
  return $("body")
    .text()
    .replace(/[ \t\f\v\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

export function extractPage(input: ExtractInput): PageCapture {
  const { html, url } = input;
  const finalUrl = input.finalUrl ?? url;
  const $ = cheerio.load(html);

  const jsonld: unknown[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const graph = parsed && typeof parsed === "object" && "@graph" in parsed ? parsed["@graph"] : undefined;
      if (Array.isArray(parsed)) jsonld.push(...parsed);
      else if (Array.isArray(graph)) jsonld.push(...graph);
      else jsonld.push(parsed);
    } catch {
      jsonld.push({ "@invalid": true, raw: raw.slice(0, 500) });
    }
  });

  const meta = (name: string) =>
    $(`meta[name="${name}" i]`).attr("content")?.trim() ??
    $(`meta[property="${name}" i]`).attr("content")?.trim() ??
    null;

  const headings: { level: number; text: string }[] = [];
  $("h1, h2, h3, h4, h5, h6").each((_, el) => {
    const text = $(el).text().replace(/\s+/g, " ").trim();
    headings.push({ level: Number(el.tagName.slice(1)), text });
  });

  const images: ImageInfo[] = [];
  $("img").each((_, el) => {
    const $el = $(el);
    const src = $el.attr("src") ?? $el.attr("data-src") ?? "";
    const alt = $el.attr("alt");
    images.push({
      src: absolute(src, finalUrl) ?? src,
      alt: alt === undefined ? null : alt,
      decorative: $el.attr("role") === "presentation" || $el.attr("aria-hidden") === "true" || alt === "",
      loading: $el.attr("loading") ?? null,
      naturalWidth: $el.attr("data-natural-width") ? Number($el.attr("data-natural-width")) : undefined,
      renderedWidth: $el.attr("data-rendered-width") ? Number($el.attr("data-rendered-width")) : undefined,
      belowFold:
        $el.attr("data-below-fold") === "true"
          ? true
          : $el.attr("data-below-fold") === "false"
            ? false
            : undefined,
    });
  });

  const videos: VideoInfo[] = [];
  $("video").each((_, el) => {
    const $el = $(el);
    videos.push({
      src: $el.attr("src") ?? $el.find("source").attr("src") ?? null,
      autoplay: $el.attr("autoplay") !== undefined,
      preload: $el.attr("preload") ?? null,
      poster: $el.attr("poster") ?? null,
    });
  });

  const links: LinkInfo[] = [];
  $("a[href]").each((_, el) => {
    const $el = $(el);
    const raw = ($el.attr("href") ?? "").trim();
    const text = $el.text().replace(/\s+/g, " ").trim();
    const inNav = $el.closest("nav, header").length > 0;
    const inFooter = $el.closest("footer").length > 0;
    if (raw === "#" || raw === "" || raw.startsWith("javascript:")) {
      links.push({ href: raw || "#", text, internal: true, inNav, inFooter });
      return;
    }
    const abs = absolute(raw, finalUrl);
    if (!abs) return;
    links.push({ href: abs, text, internal: sameSite(abs, finalUrl), inNav, inFooter });
  });

  const hreflang: { lang: string; href: string }[] = [];
  $('link[rel="alternate"][hreflang]').each((_, el) => {
    hreflang.push({
      lang: $(el).attr("hreflang") ?? "",
      href: absolute($(el).attr("href") ?? "", finalUrl) ?? "",
    });
  });

  const text = visibleText(html);
  const canonicalHref = $('link[rel="canonical"]').attr("href");

  return {
    ua: input.ua,
    mode: input.mode,
    url,
    finalUrl,
    status: input.status ?? 200,
    headers: input.headers ?? {},
    html,
    visibleText: text,
    wordCount: countWords(text),
    title: $("title").first().text().replace(/\s+/g, " ").trim() || null,
    metaDescription: meta("description"),
    metaRobots: meta("robots"),
    canonical: canonicalHref ? absolute(canonicalHref, finalUrl) : null,
    htmlLang: $("html").attr("lang")?.trim() || null,
    hreflang,
    h1: headings.filter((h) => h.level === 1).map((h) => h.text),
    headings,
    images,
    videos,
    links,
    jsonld,
  };
}
