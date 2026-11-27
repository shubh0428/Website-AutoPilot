import { XMLParser } from "fast-xml-parser";

export interface SitemapParse {
  urls: { loc: string; lastmod?: string }[];
  children: string[]; // nested sitemaps from a sitemap index
}

const parser = new XMLParser({ ignoreAttributes: true, trimValues: true });

const asArray = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);

export function parseSitemap(xml: string): SitemapParse {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return { urls: [], children: [] };
  }
  const urlset = doc.urlset as { url?: unknown } | undefined;
  const index = doc.sitemapindex as { sitemap?: unknown } | undefined;
  const urls = asArray(
    urlset?.url as { loc?: string; lastmod?: string } | { loc?: string; lastmod?: string }[] | undefined,
  )
    .filter((u) => typeof u?.loc === "string")
    .map((u) => ({ loc: String(u.loc).trim(), lastmod: u.lastmod ? String(u.lastmod) : undefined }));
  const children = asArray(index?.sitemap as { loc?: string } | { loc?: string }[] | undefined)
    .filter((s) => typeof s?.loc === "string")
    .map((s) => String(s.loc).trim());
  return { urls, children };
}
