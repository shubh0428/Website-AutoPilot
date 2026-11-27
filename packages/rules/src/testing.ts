// Builders for crawl data: used by rule tests, fixtures and the Judge (which judges a handful of pages).
import type {
  BotKey,
  CrawlPage,
  CrawlResult,
  Fact,
  PageType,
  RuleContext,
  Site,
  SiteStack,
} from "@autopilot/core";
import { extractPage } from "./extract";

export interface PageSpec {
  url: string;
  raw: string; // raw HTML as served to our crawler
  rendered?: string; // HTML after JavaScript (human view)
  status?: number;
  pageType?: PageType;
  depth?: number;
  inbound?: number;
  bots?: Partial<Record<BotKey, string>>; // raw HTML per bot UA, defaults to raw
  headers?: Record<string, string>;
  renderedExtras?: Partial<
    Pick<CrawlPage["raw"], "overlays" | "axeViolations" | "lighthouse" | "networkJson">
  >;
}

export function makePage(spec: PageSpec): CrawlPage {
  const status = spec.status ?? 200;
  const raw = extractPage({
    html: spec.raw,
    url: spec.url,
    status,
    headers: spec.headers,
    ua: "human",
    mode: "raw",
  });
  const rendered = spec.rendered
    ? {
        ...extractPage({ html: spec.rendered, url: spec.url, status, ua: "human", mode: "rendered" }),
        ...spec.renderedExtras,
      }
    : undefined;
  const bots: CrawlPage["bots"] = {};
  for (const [k, html] of Object.entries(spec.bots ?? {})) {
    bots[k as BotKey] = extractPage({ html: html!, url: spec.url, status, ua: k as BotKey, mode: "raw" });
  }
  const u = new URL(spec.url);
  return {
    url: spec.url,
    path: u.pathname,
    depth: spec.depth ?? (u.pathname === "/" ? 0 : 1),
    status,
    pageType: spec.pageType ?? (u.pathname === "/" ? "home" : "other"),
    inboundInternalLinks: spec.inbound ?? 3,
    raw,
    rendered,
    bots,
  };
}

export function makeCrawl(
  siteUrl: string,
  pages: CrawlPage[],
  extra: Partial<CrawlResult> = {},
): CrawlResult {
  const now = new Date().toISOString();
  return {
    siteUrl,
    origin: new URL(siteUrl).origin,
    startedAt: now,
    finishedAt: now,
    pages,
    notFoundProbes: [],
    ...extra,
  };
}

export function makeSite(url: string, patch: Partial<Site> = {}): Site {
  const u = new URL(url);
  return {
    id: "00000000-0000-0000-0000-000000000001",
    orgId: "00000000-0000-0000-0000-000000000002",
    url,
    domain: u.hostname.replace(/^www\./, ""),
    name: u.hostname,
    status: "scanning",
    autopilotEnabled: false,
    killSwitch: false,
    timezone: "UTC",
    language: "en",
    niche: null,
    approvalMode: "strict",
    trustMonthStarted: null,
    ...patch,
  };
}

export const EMPTY_STACK: SiteStack = {
  host: null,
  framework: null,
  cms: null,
  database: null,
  builder: null,
  cdn: null,
  confidence: {},
  confirmed: false,
};

export function makeContext(
  crawl: CrawlResult,
  patch: Partial<RuleContext> & { facts?: Fact[] } = {},
): RuleContext {
  return { site: makeSite(crawl.siteUrl), stack: EMPTY_STACK, crawl, facts: [], ...patch };
}

/** A plain, healthy HTML page for "passing" fixtures. */
export function healthyHtml(
  opts: {
    title?: string;
    description?: string;
    h1?: string;
    body?: string;
    head?: string;
    footer?: string;
  } = {},
): string {
  const title = opts.title ?? "Studio Nord interior design in Copenhagen";
  const description =
    opts.description ??
    "Studio Nord designs calm, practical homes and offices in Copenhagen. See projects, prices and how we work.";
  return `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="${description}">
<link rel="canonical" href="https://studionord.example/">${opts.head ?? ""}</head>
<body><header><nav><a href="/">Home</a><a href="/projects">Projects</a><a href="/about">About</a></nav></header>
<main><h1>${opts.h1 ?? "Interior design for calm homes"}</h1>
<p>${opts.body ?? "We design homes and small offices in Copenhagen. Every project starts with a site visit and a fixed fee proposal. Our team of six designers has finished more than 120 projects since 2015."}</p>
<h2>Recent projects</h2><p>Nyhavn apartment, Vesterbro office, Frederiksberg townhouse.</p></main>
<footer>${opts.footer ?? '<a href="/privacy">Privacy</a> <a href="/terms">Terms</a>'}</footer></body></html>`;
}
