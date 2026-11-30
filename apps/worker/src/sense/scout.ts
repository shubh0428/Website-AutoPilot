// Scout: finds the pages of a site. robots.txt, sitemaps and a breadth first walk over internal links
// from the home page, plus soft 404 probes, host variants, llms.txt and broken link checks.
// Private paths (isPrivatePath) are never fetched and never followed, only reported by the rules.
import { randomBytes } from "node:crypto";
import type { CrawlPage, CrawlResult, FetchedFile, PageType } from "@autopilot/core";
import {
  extractPage,
  isAllowed,
  isPrivatePath,
  parseRobots,
  parseSitemap,
  type Robots,
} from "@autopilot/rules";
import { AbortError } from "../runtime/sleep";
import { log } from "../runtime/log";
import type { ToolLog } from "../runtime/tool-log";
import { BlockedUrlError, isLocalHost, politeFetch, type FetchResult } from "./http";

/** Our robots.txt token (spec section 17). Without a group of its own the "*" group applies. */
export const OUR_ROBOTS_TOKEN = "AutopilotCoreBot";

export interface ScoutOptions {
  siteUrl: string;
  maxPages: number; // free scan 25, full scan 200
  signal: AbortSignal;
  /** Extra HEAD or GET checks for internal link targets beyond the page budget. */
  maxExtraLinkChecks?: number;
  /** Distinct links to other websites to check for 404 or 410 (C12). Off by default; the full scan turns it on. */
  maxExternalLinkChecks?: number;
  onProgress?: (done: number, total: number, url: string) => Promise<void> | void;
  /** Writes one tool_call event per page read, sampled, so the owner sees the crawl live. */
  toolLog?: ToolLog;
}

export interface LinkEdge {
  from: string;
  to: string;
  internal: boolean;
  status: number | null; // known status of the target, null when not checked
}

export interface ScoutResult {
  crawl: CrawlResult;
  links: LinkEdge[];
  robots: Robots | null;
}

const NON_PAGE_EXT_RE =
  /\.(?:jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|pdf|zip|gz|rar|7z|mp4|webm|mov|avi|mp3|wav|ogg|woff2?|ttf|eot|otf|css|js|mjs|json|xml|txt|csv|xlsx?|docx?|pptx?|dmg|exe)$/i;
const TEXT_BODY_LIMIT = 512 * 1024;
const SITEMAP_CHILD_LIMIT = 3;

/** Canonical form used as the identity of a page: no hash, no trailing "?". */
export function normalizeUrl(href: string, base?: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    if (u.search === "?") u.search = "";
    return u.toString();
  } catch {
    return null;
  }
}

const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, "");

export function sameSite(a: string, origin: string): boolean {
  try {
    return bareHost(new URL(a).hostname) === bareHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}

export function pageTypeOf(path: string): PageType {
  const p = path.toLowerCase();
  if (p === "/" || p === "") return "home";
  if (/^\/(?:[a-z]{2}\/)?(blog|news|articles?|insights|journal|posts?)(\/|$)/.test(p)) return "blog";
  if (/(privacy|terms|legal|cookies?|imprint|impressum|disclaimer|gdpr)/.test(p)) return "legal";
  if (/^\/(?:[a-z]{2}\/)?(products?|shop|store|collections)(\/|$)/.test(p)) return "product";
  if (/^\/(?:[a-z]{2}\/)?(projects?|portfolio|case-stud(?:y|ies)|work|properties|listings?)(\/|$)/.test(p))
    return "project";
  if (/^\/(?:[a-z]{2}\/)?(locations?|areas?|cities|city|offices?)(\/|$)/.test(p)) return "location";
  return "other";
}

async function fetchFile(url: string, signal: AbortSignal): Promise<FetchedFile | null> {
  try {
    const r = await politeFetch(url, { signal, maxBytes: TEXT_BODY_LIMIT, textOnly: true });
    return { url, status: r.status, body: r.status < 400 ? r.body : "" };
  } catch (e) {
    if (e instanceof AbortError) throw e;
    log.warn("scout: file fetch failed", { url, error: (e as Error).message });
    return null;
  }
}

/** HEAD first (cheap), GET when the server does not support HEAD. */
async function checkStatus(url: string, signal: AbortSignal): Promise<number | null> {
  try {
    const head = await politeFetch(url, { method: "HEAD", signal });
    if (head.status !== 405 && head.status !== 501 && head.status !== 403) return head.status;
    const get = await politeFetch(url, { signal, maxBytes: 64 * 1024, textOnly: true });
    return get.status;
  } catch (e) {
    if (e instanceof AbortError) throw e;
    return null;
  }
}

function hostVariantUrls(origin: string): string[] {
  const u = new URL(origin);
  const bare = bareHost(u.hostname);
  const port = u.port ? `:${u.port}` : "";
  const out: string[] = [];
  for (const scheme of ["http", "https"])
    for (const host of [bare, `www.${bare}`]) out.push(`${scheme}://${host}${port}/`);
  return out;
}

export async function scout(opts: ScoutOptions): Promise<ScoutResult> {
  const { signal, maxPages } = opts;
  const maxExtraChecks = opts.maxExtraLinkChecks ?? 50;
  const maxExternalChecks = opts.maxExternalLinkChecks ?? 0;
  const startedAt = new Date().toISOString();
  const start = normalizeUrl(opts.siteUrl);
  if (!start) throw new Error("The site address is not a valid web address");
  const startUrl = new URL(start);
  let origin = startUrl.origin;
  const local = isLocalHost(startUrl.hostname);

  // robots.txt first so every later fetch can obey it.
  const tools = opts.toolLog;
  const readFile = (url: string, step: { action: string; message: string; fail: string; sample: string }) =>
    tools
      ? tools.run(
          {
            connector: "site",
            action: step.action,
            target: url,
            message: step.message,
            failMessage: step.fail,
            agent: "Scout",
            sample: step.sample,
          },
          () => fetchFile(url, signal),
          (file) => ({
            ok: !!file && file.status < 400,
            detail: file ? `the site answered ${file.status}` : "the site did not answer",
          }),
        )
      : fetchFile(url, signal);
  const robotsTxt = await readFile(`${origin}/robots.txt`, {
    action: "read the robots file",
    message: "Read the robots file, which tells search engines what they may look at",
    fail: "This site has no robots file yet",
    sample: "site:robots",
  });
  const robots = robotsTxt && robotsTxt.status < 400 && robotsTxt.body ? parseRobots(robotsTxt.body) : null;
  const allowed = (url: string) => {
    if (isPrivatePath(url)) return false;
    if (!robots) return true;
    const u = new URL(url);
    return isAllowed(robots, OUR_ROBOTS_TOKEN, `${u.pathname}${u.search}`);
  };

  // Sitemaps: robots.txt Sitemap lines plus /sitemap.xml; index children up to 3.
  const sitemapCandidates = new Set<string>();
  for (const s of robots?.sitemaps ?? []) {
    const n = normalizeUrl(s, origin);
    if (n && sameSite(n, origin)) sitemapCandidates.add(n);
  }
  sitemapCandidates.add(`${origin}/sitemap.xml`);
  const sitemapSources: string[] = [];
  const sitemapUrls: { loc: string; lastmod?: string }[] = [];
  let sitemapStatus = 0;
  let childBudget = SITEMAP_CHILD_LIMIT;
  const fetchedSitemaps = new Set<string>();
  const loadSitemap = async (url: string, isChild: boolean) => {
    if (fetchedSitemaps.has(url) || isPrivatePath(url)) return;
    fetchedSitemaps.add(url);
    const file = await readFile(url, {
      action: "read sitemap",
      message: `Read the sitemap ${url}`,
      fail: `There is no sitemap at ${url}`,
      sample: "site:sitemap",
    });
    if (!file) return;
    if (!isChild && sitemapStatus === 0) sitemapStatus = file.status;
    if (file.status >= 400 || !file.body) return;
    const parsed = parseSitemap(file.body);
    if (parsed.urls.length || parsed.children.length) sitemapSources.push(url);
    sitemapUrls.push(...parsed.urls);
    for (const child of parsed.children) {
      if (childBudget <= 0) break;
      const n = normalizeUrl(child, origin);
      if (!n || !sameSite(n, origin)) continue;
      childBudget--;
      await loadSitemap(n, true);
    }
  };
  for (const s of sitemapCandidates) await loadSitemap(s, false);

  // Breadth first walk over internal links. Link targets first, sitemap only URLs fill the rest.
  const pages: CrawlPage[] = [];
  const statusByUrl = new Map<string, number>();
  const seen = new Set<string>();
  const edges = new Map<string, LinkEdge>();
  const queue: { url: string; depth: number }[] = [{ url: start, depth: 0 }];
  seen.add(start);
  let sitemapQueued = false;

  const enqueue = (url: string, depth: number) => {
    if (seen.has(url)) return;
    seen.add(url);
    queue.push({ url, depth });
  };

  while (pages.length < maxPages) {
    if (signal.aborted) throw new AbortError();
    let next = queue.shift();
    if (!next && !sitemapQueued) {
      sitemapQueued = true;
      // Pages only reachable through the sitemap have no link depth: recorded as -1.
      for (const s of sitemapUrls) {
        const n = normalizeUrl(s.loc, origin);
        if (n && sameSite(n, origin) && !NON_PAGE_EXT_RE.test(new URL(n).pathname)) enqueue(n, -1);
      }
      next = queue.shift();
    }
    if (!next) break;
    if (!allowed(next.url)) continue;

    const requested = next.url;
    const readPage = () => politeFetch(requested, { signal, textOnly: true });
    let res: FetchResult;
    try {
      res = tools
        ? await tools.run(
            {
              connector: "site",
              action: "read page",
              target: requested,
              message: `Read the page ${requested}`,
              failMessage: `Could not read the page ${requested}`,
              agent: "Scout",
              sample: "site:page",
            },
            readPage,
            (r) => ({ ok: r.status < 400, detail: `the site answered ${r.status}` }),
          )
        : await readPage();
    } catch (e) {
      if (e instanceof AbortError) throw e;
      if (e instanceof BlockedUrlError) continue;
      // The home page must load; other pages are skipped on network errors.
      if (pages.length === 0) throw e;
      log.warn("scout: page fetch failed", { url: next.url, error: (e as Error).message });
      continue;
    }
    statusByUrl.set(next.url, res.status);
    const finalUrl = normalizeUrl(res.finalUrl) ?? next.url;
    if (pages.length === 0 && finalUrl !== next.url && sameSite(finalUrl, origin)) {
      // The home page redirected (http to https, www or not): crawl the final origin from now on.
      origin = new URL(finalUrl).origin;
    }
    if (finalUrl !== next.url) {
      statusByUrl.set(finalUrl, res.status);
      // Redirect to a page that is already known or queued: that page is crawled on its own.
      if (pages.length > 0 && seen.has(finalUrl)) continue;
      seen.add(finalUrl);
    }
    if (!sameSite(finalUrl, origin)) continue; // redirected off site
    const html = /html/i.test(res.headers["content-type"] ?? "") || /^\s*<(!doctype|html)/i.test(res.body);
    if (!html && res.status < 400) continue; // a file, not a page

    const url = finalUrl;
    const raw = extractPage({
      html: html ? res.body : "",
      url,
      finalUrl,
      status: res.status,
      headers: res.headers,
      ua: "human",
      mode: "raw",
    });
    const path = new URL(url).pathname;
    const page: CrawlPage = {
      url,
      path,
      depth: next.depth,
      status: res.status,
      pageType: pageTypeOf(path),
      inboundInternalLinks: 0,
      raw,
      bots: {},
    };
    pages.push(page);
    await opts.onProgress?.(pages.length, maxPages, url);

    if (res.status >= 400) continue;
    const childDepth = next.depth < 0 ? -1 : next.depth + 1;
    for (const link of raw.links) {
      const to = normalizeUrl(link.href);
      if (!to) continue;
      const internal = sameSite(to, origin);
      const key = `${url} ${to}`;
      if (!edges.has(key)) edges.set(key, { from: url, to, internal, status: null });
      if (!internal || isPrivatePath(to)) continue; // never follow private paths
      if (NON_PAGE_EXT_RE.test(new URL(to).pathname)) continue;
      enqueue(to, childDepth);
    }
  }
  if (!pages.length) throw new Error("The home page could not be loaded");

  // Inbound internal links: distinct source pages per target.
  const inbound = new Map<string, Set<string>>();
  for (const e of edges.values()) {
    if (!e.internal || e.from === e.to) continue;
    const set = inbound.get(e.to) ?? new Set<string>();
    set.add(e.from);
    inbound.set(e.to, set);
  }
  for (const p of pages) p.inboundInternalLinks = inbound.get(p.url)?.size ?? 0;

  // Broken internal links: statuses we already know, plus up to N extra checks for unvisited targets.
  const checkLink = (url: string) =>
    tools
      ? tools.run(
          {
            connector: "site",
            action: "check a link",
            target: url,
            message: `Checked where the link to ${url} goes`,
            failMessage: `Could not check the link to ${url}`,
            agent: "Scout",
            sample: "site:link",
          },
          () => checkStatus(url, signal),
          (status) => ({
            ok: status !== null && status < 400,
            detail: status === null ? "no answer" : `the page answered ${status}`,
          }),
        )
      : checkStatus(url, signal);
  let extra = maxExtraChecks;
  for (const e of edges.values()) {
    if (!e.internal) continue;
    if (statusByUrl.has(e.to)) {
      e.status = statusByUrl.get(e.to)!;
      continue;
    }
    if (extra <= 0 || isPrivatePath(e.to) || !allowed(e.to) || NON_PAGE_EXT_RE.test(new URL(e.to).pathname))
      continue;
    extra--;
    const status = await checkLink(e.to);
    if (status !== null) {
      statusByUrl.set(e.to, status);
      e.status = status;
    }
  }
  // Outbound links (C12): a few distinct external targets; only 404 and 410 count, since other sites often
  // answer bots with 403 or 429 while working fine for people.
  const external = new Map<string, number | null>();
  for (const e of edges.values()) {
    if (e.internal || !/^https?:/i.test(e.to) || external.size >= maxExternalChecks) continue;
    if (!external.has(e.to)) external.set(e.to, await checkLink(e.to));
  }
  const brokenLinks = [...edges.values()]
    .filter((e) => e.internal && e.status !== null && e.status >= 400)
    .map((e) => ({ from: e.from, to: e.to, status: e.status!, internal: true }));
  for (const e of edges.values()) {
    const status = e.internal ? null : external.get(e.to);
    if (status === 404 || status === 410)
      brokenLinks.push({ from: e.from, to: e.to, status, internal: false });
  }

  // Soft 404 probes: 2 paths that cannot exist.
  const notFoundProbes: CrawlResult["notFoundProbes"] = [];
  for (let i = 0; i < 2; i++) {
    const url = `${origin}/autopilot-check-${randomBytes(6).toString("hex")}`;
    try {
      const r = await politeFetch(url, { signal, textOnly: true });
      const cap = extractPage({
        html: r.body,
        url,
        finalUrl: r.finalUrl,
        status: r.status,
        ua: "human",
        mode: "raw",
      });
      notFoundProbes.push({ url, status: r.status, wordCount: cap.wordCount, title: cap.title });
    } catch (e) {
      if (e instanceof AbortError) throw e;
    }
  }

  // http, https, www and bare host variants with their redirect chains (not for local test sites).
  let hostVariants: CrawlResult["hostVariants"];
  if (!local) {
    hostVariants = [];
    for (const requested of hostVariantUrls(origin)) {
      try {
        const r = await politeFetch(requested, { method: "HEAD", signal });
        hostVariants.push({ requested, chain: r.chain });
      } catch (e) {
        if (e instanceof AbortError) throw e;
        hostVariants.push({ requested, chain: [{ url: requested, status: 0 }] });
      }
    }
  }

  const llmsTxt = (await fetchFile(`${origin}/llms.txt`, signal)) ?? undefined;

  const crawl: CrawlResult = {
    siteUrl: pages[0]!.url,
    origin,
    startedAt,
    finishedAt: new Date().toISOString(),
    pages,
    robotsTxt: robotsTxt ?? undefined,
    sitemap: sitemapStatus
      ? { sources: sitemapSources, urls: sitemapUrls, status: sitemapStatus }
      : undefined,
    llmsTxt,
    notFoundProbes,
    hostVariants,
    brokenLinks,
  };
  return { crawl, links: [...edges.values()], robots };
}
