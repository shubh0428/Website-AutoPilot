// Lens: the bot's eye view. For key pages, a raw fetch per bot user agent and a Chromium render as a person
// sees it (images measured, overlays, page JSON calls, axe, lab LCP and CLS, screenshot).
// One browser per job; the caller closes it. Private paths are never opened, sensitive JSON is never stored.
import { createHash } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type BrowserContext, type Response as PwResponse } from "playwright";
import type { BotKey, CrawlPage, CrawlResult, OverlayInfo, PageCapture } from "@autopilot/core";
import { BOT_BY_KEY, BOTS, FREE_SCAN_BOTS, HUMAN_USER_AGENT } from "@autopilot/core";
import { extractPage, isPrivatePath, SENSITIVE_ENTITY_RE } from "@autopilot/rules";
import { AbortError, sleep } from "../runtime/sleep";
import { log } from "../runtime/log";
import type { ToolLog } from "../runtime/tool-log";
import { politeFetch, politeWait } from "./http";
import { sameSite } from "./scout";
import { MAX_MEASURED_NODES, measuredContrast } from "./contrast";

const VIEWPORT = { width: 1366, height: 900 };
const NAV_TIMEOUT_MS = 15_000;
const OVERLAY_CHECKS_MS = [1500, 5000];
const OVERLAY_MIN_COVERAGE = 0.3;
const JSON_MAX_BYTES = 200 * 1024;
const JSON_MAX_PER_PAGE = 20;
const RENDER_CONCURRENCY = 2;
const API_HOST_RE =
  /(^|\.)api\.|\.supabase\.co$|firebaseio\.com$|firestore\.googleapis\.com$|\.convex\.cloud$/i;

// Browser side scripts are strings so the worker does not need DOM types.
const METRICS_INIT = `(() => {
  const m = (window.__apMetrics = { lcp: 0, cls: 0 });
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) m.lcp = e.startTime; })
      .observe({ type: "largest-contentful-paint", buffered: true });
  } catch {}
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) m.cls += e.value; })
      .observe({ type: "layout-shift", buffered: true });
  } catch {}
})()`;

const READ_METRICS = `(() => window.__apMetrics ?? { lcp: 0, cls: 0 })()`;

const MARK_IMAGES = `(() => {
  const vh = window.innerHeight;
  for (const img of Array.from(document.images)) {
    const r = img.getBoundingClientRect();
    if (img.naturalWidth > 0) img.setAttribute("data-natural-width", String(img.naturalWidth));
    if (r.width > 0) img.setAttribute("data-rendered-width", String(Math.round(r.width)));
    img.setAttribute("data-below-fold", String(r.top + window.scrollY >= vh));
  }
})()`;

const FIND_OVERLAYS = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight, area = vw * vh;
  const found = [];
  for (const el of Array.from(document.querySelectorAll("body *"))) {
    const cs = getComputedStyle(el);
    if (cs.position !== "fixed" && cs.position !== "absolute") continue;
    const z = parseInt(cs.zIndex, 10);
    if (!(z >= 10)) continue;
    if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) < 0.1) continue;
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    const coverage = (w * h) / area;
    if (coverage < ${OVERLAY_MIN_COVERAGE}) continue;
    if (found.some((f) => f.el.contains(el))) continue;
    const cls = typeof el.className === "string" ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : [];
    const selector = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + cls.map((c) => "." + c).join("");
    found.push({ el, selector, coverage: Math.round(coverage * 100) / 100 });
  }
  return found.map(({ selector, coverage }) => ({ selector, coverage }));
})()`;

/** Bots Lens fetches: the free scan pair, or every bot with a distinct user agent string. */
export function lensBots(kind: "free" | "full"): BotKey[] {
  if (kind === "free") return [...FREE_SCAN_BOTS];
  const seen = new Set<string>();
  return BOTS.filter((b) => !seen.has(b.userAgent) && seen.add(b.userAgent)).map((b) => b.key);
}

/** Home plus the most linked healthy HTML pages. */
export function pickKeyPages(crawl: CrawlResult, extra: number): CrawlPage[] {
  const home = crawl.pages.find((p) => p.depth === 0) ?? crawl.pages[0];
  if (!home) return [];
  const rest = crawl.pages
    .filter((p) => p !== home && p.status >= 200 && p.status < 300 && p.raw.html)
    .sort((a, b) => b.inboundInternalLinks - a.inboundInternalLinks || a.depth - b.depth)
    .slice(0, extra);
  return [home, ...rest];
}

export const urlHash = (url: string) => createHash("sha1").update(url).digest("hex").slice(0, 16);

export interface RenderOptions {
  signal: AbortSignal;
  origin: string;
  /** Store the viewport screenshot and return its storage path. Omitted: no screenshot (free scans). */
  screenshot?: (url: string, jpeg: Uint8Array) => Promise<string | null>;
  /** Extra request headers, for example a Vercel preview bypass. */
  headers?: Record<string, string>;
}

export interface RenderOutput {
  capture: PageCapture;
  networkHosts: string[];
}

/**
 * One Chromium for the whole worker, not one per job. Launching Chromium costs about the same memory
 * as keeping it, so a shared process keeps the peak flat however many jobs run, and skips the launch
 * each time. Pages and contexts are still closed per job, which is what actually holds memory.
 * close() releases this job's contexts; shutdownBrowser() ends the process when the worker stops.
 */
let sharedBrowser: Promise<Browser> | null = null;

export async function sharedChromium(): Promise<Browser> {
  const existing = sharedBrowser;
  if (existing) {
    const b = await existing.catch(() => null);
    if (b?.isConnected()) return b;
    sharedBrowser = null; // it crashed or was killed; start a fresh one
  }
  sharedBrowser ??= chromium.launch({ headless: true });
  return sharedBrowser;
}

/** The shared browser if one is running, without starting one. Lets tests observe reuse. */
export async function activeBrowser(): Promise<Browser | null> {
  return sharedBrowser ? await sharedBrowser.catch(() => null) : null;
}

/** Ends the shared browser. Called when the worker shuts down or the kill switch fires. */
export async function shutdownBrowser(): Promise<void> {
  const b = sharedBrowser;
  sharedBrowser = null;
  if (b) await (await b.catch(() => null))?.close().catch(() => undefined);
}

export class Renderer {
  private contexts = new Set<BrowserContext>();

  private async launch(signal: AbortSignal): Promise<Browser> {
    const b = await sharedChromium();
    signal.addEventListener("abort", () => void this.close(), { once: true });
    return b;
  }

  /** Closes what this job opened. The browser itself stays up for the next job. */
  async close(): Promise<void> {
    const open = [...this.contexts];
    this.contexts.clear();
    await Promise.all(open.map((c) => c.close().catch(() => undefined)));
  }

  async render(url: string, opts: RenderOptions): Promise<RenderOutput> {
    const { signal } = opts;
    if (signal.aborted) throw new AbortError();
    if (isPrivatePath(url)) throw new Error("Private paths are never opened");
    const browser = await this.launch(signal);
    const context = await browser.newContext({
      userAgent: HUMAN_USER_AGENT,
      viewport: VIEWPORT,
      ...(opts.headers && Object.keys(opts.headers).length ? { extraHTTPHeaders: opts.headers } : {}),
    });
    this.contexts.add(context);
    try {
      const page = await context.newPage();
      // Scripts on the page may navigate anywhere; never let a document load from a private path.
      await page.route(
        (u) => isPrivatePath(u.href),
        (route) =>
          route.request().isNavigationRequest() ? route.abort("blockedbyclient") : route.continue(),
      );
      await page.addInitScript({ content: METRICS_INIT });

      const hosts = new Set<string>();
      page.on("request", (req) => {
        try {
          hosts.add(new URL(req.url()).hostname);
        } catch {
          // ignore data: and blob: URLs
        }
      });
      const networkJson: { url: string; body: unknown }[] = [];
      const pending: Promise<void>[] = [];
      page.on("response", (res) => {
        pending.push(captureJson(res, opts.origin, networkJson).catch(() => undefined));
      });

      await politeWait(url, signal);
      const t0 = Date.now();
      const overlays: OverlayInfo[] = [];
      const overlayChecks = (async () => {
        for (const at of OVERLAY_CHECKS_MS) {
          const wait = t0 + at - Date.now();
          if (wait > 0) await sleep(wait, signal);
          try {
            const found = (await page.evaluate(FIND_OVERLAYS)) as { selector: string; coverage: number }[];
            for (const f of found)
              if (!overlays.some((o) => o.selector === f.selector))
                overlays.push({ ...f, appearedAfterMs: Date.now() - t0 });
          } catch {
            // the page was navigating; the next check catches it
          }
        }
      })().catch(() => undefined); // only rejects on abort, checked below
      let response: PwResponse | null = null;
      try {
        response = await page.goto(url, { waitUntil: "networkidle", timeout: NAV_TIMEOUT_MS });
      } catch (e) {
        if (signal.aborted) throw new AbortError();
        // Network never went idle within 15 s: keep what has loaded so far.
        if (!/timeout/i.test((e as Error).message)) throw e;
      }
      await overlayChecks;
      if (signal.aborted) throw new AbortError();
      await Promise.all(pending);

      const metrics = (await page.evaluate(READ_METRICS)) as { lcp: number; cls: number };
      await page.evaluate(MARK_IMAGES);
      const html = await page.content();
      let axeViolations: PageCapture["axeViolations"] = [];
      try {
        const axe = await new AxeBuilder({ page }).analyze();
        axeViolations = axe.violations.map((v) => ({
          id: v.id,
          impact: v.impact ?? null,
          nodes: v.nodes.length,
          help: v.help,
          // Keep what was measured for the checks where a fix needs the real values. Only contrast
          // for now, because it is the one where the numbers alone make a repair possible.
          ...(v.id === "color-contrast"
            ? { measured: v.nodes.slice(0, MAX_MEASURED_NODES).map(measuredContrast) }
            : {}),
        }));
      } catch (e) {
        if (signal.aborted) throw new AbortError();
        log.warn("lens: axe failed", { url, error: (e as Error).message });
      }
      let screenshotPath: string | undefined;
      if (opts.screenshot) {
        const jpeg = await page.screenshot({ type: "jpeg", quality: 70 });
        screenshotPath = (await opts.screenshot(url, jpeg)) ?? undefined;
      }

      const capture: PageCapture = {
        ...extractPage({
          html,
          url,
          finalUrl: page.url(),
          status: response?.status() ?? 0,
          headers: response?.headers() ?? {},
          ua: "human",
          mode: "rendered",
        }),
        networkJson,
        overlays,
        axeViolations,
        lighthouse: { lcpMs: Math.round(metrics.lcp), cls: Math.round(metrics.cls * 1000) / 1000 },
        screenshotPath,
      };
      return { capture, networkHosts: [...hosts] };
    } finally {
      this.contexts.delete(context);
      await context.close().catch(() => undefined);
    }
  }
}

/** Keeps JSON the page itself fetched from its own site or an API host. Sensitive entities are never stored. */
async function captureJson(
  res: PwResponse,
  origin: string,
  out: { url: string; body: unknown }[],
): Promise<void> {
  if (out.length >= JSON_MAX_PER_PAGE) return;
  const req = res.request();
  if (req.resourceType() !== "fetch" && req.resourceType() !== "xhr") return;
  if (res.status() !== 200) return;
  const headers = res.headers();
  if (!/json/i.test(headers["content-type"] ?? "")) return;
  const url = res.url();
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return;
  }
  if (!sameSite(url, origin) && !API_HOST_RE.test(u.hostname)) return;
  if (SENSITIVE_ENTITY_RE.test(decodeURIComponent(`${u.pathname} ${u.search}`).replace(/[/_?&=.,-]+/g, " ")))
    return;
  if (Number(headers["content-length"] ?? 0) > JSON_MAX_BYTES) return;
  const buf = await res.body();
  if (buf.byteLength > JSON_MAX_BYTES) return;
  out.push({ url, body: JSON.parse(buf.toString("utf8")) as unknown });
}

export interface LensOptions {
  crawl: CrawlResult;
  extraKeyPages: number;
  bots: BotKey[];
  renderer: Renderer;
  signal: AbortSignal;
  screenshot?: RenderOptions["screenshot"];
  onProgress?: (done: number, total: number, url: string) => Promise<void> | void;
  /** Writes one tool_call event per bot read and per render, sampled. */
  toolLog?: ToolLog;
}

export interface LensResult {
  keyPages: string[];
  networkHosts: string[];
}

/** Fills page.bots and page.rendered on the key pages of the crawl. */
export async function lens(opts: LensOptions): Promise<LensResult> {
  const { crawl, signal } = opts;
  const keyPages = pickKeyPages(crawl, opts.extraKeyPages);
  const hosts = new Set<string>();
  const total = keyPages.length * (opts.bots.length + 1);
  let done = 0;
  const tick = async (url: string) => {
    done++;
    await opts.onProgress?.(done, total, url);
  };

  const tools = opts.toolLog;
  const fetchBots = async () => {
    for (const page of keyPages) {
      for (const key of opts.bots) {
        try {
          const read = () => politeFetch(page.url, { ua: BOT_BY_KEY[key].userAgent, signal, textOnly: true });
          const r = tools
            ? await tools.run(
                {
                  connector: "site",
                  action: "read page as a bot",
                  target: page.url,
                  message: `Read ${page.url} the way ${BOT_BY_KEY[key].owner} ${BOT_BY_KEY[key].token} sees it`,
                  failMessage: `Could not read ${page.url} as ${BOT_BY_KEY[key].token}`,
                  agent: "Lens",
                  sample: "site:bot",
                },
                read,
                (out) => ({ ok: out.status < 400, detail: `the site answered ${out.status}` }),
              )
            : await read();
          const html = /html/i.test(r.headers["content-type"] ?? "") ? r.body : "";
          page.bots = {
            ...page.bots,
            [key]: extractPage({
              html,
              url: page.url,
              finalUrl: r.finalUrl,
              status: r.status,
              headers: r.headers,
              ua: key,
              mode: "raw",
            }),
          };
        } catch (e) {
          if (e instanceof AbortError) throw e;
          log.warn("lens: bot fetch failed", { url: page.url, bot: key, error: (e as Error).message });
        }
        await tick(page.url);
      }
    }
  };

  const renderAll = async () => {
    const queue = [...keyPages];
    const worker = async () => {
      for (let page = queue.shift(); page; page = queue.shift()) {
        try {
          const draw = () =>
            opts.renderer.render(page.url, { signal, origin: crawl.origin, screenshot: opts.screenshot });
          const out = tools
            ? await tools.run(
                {
                  connector: "site",
                  action: "render page",
                  target: page.url,
                  message: `Opened ${page.url} in a browser, the way a visitor sees it`,
                  failMessage: `Could not open ${page.url} in a browser`,
                  agent: "Lens",
                  sample: "site:render",
                },
                draw,
                (r) => ({ detail: `the page drew in ${r.capture.lighthouse?.lcpMs ?? 0} ms` }),
              )
            : await draw();
          page.rendered = out.capture;
          for (const h of out.networkHosts) hosts.add(h);
        } catch (e) {
          if (signal.aborted) throw new AbortError();
          log.warn("lens: render failed", { url: page.url, error: (e as Error).message });
        }
        await tick(page.url);
      }
    };
    await Promise.all(Array.from({ length: RENDER_CONCURRENCY }, worker));
  };

  await Promise.all([fetchBots(), renderAll()]);
  return { keyPages: keyPages.map((p) => p.url), networkHosts: [...hosts] };
}
