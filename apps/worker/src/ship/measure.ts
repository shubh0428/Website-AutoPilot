// Measures pages for the Judge and Sentinel: what Googlebot reads (raw HTML), the human render with
// lab LCP, and a pixel comparison of two versions of the same page.
import { chromium } from "playwright";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import type { CrawlPage } from "@autopilot/core";
import { BOT_BY_KEY } from "@autopilot/core";
import { extractPage } from "@autopilot/rules";
import { politeFetch } from "../sense/http";
import {
  looksProtected,
  previewHeaders,
  ProtectedPreviewError,
  PROTECTED_PREVIEW_MESSAGE,
} from "./preview-access";
import { Renderer } from "../sense/lens";

export interface Measured {
  page: CrawlPage;
  lcpMs: number | null;
}

export async function measurePage(renderer: Renderer, url: string, signal: AbortSignal): Promise<Measured> {
  const raw = await politeFetch(url, {
    ua: BOT_BY_KEY.googlebot.userAgent,
    signal,
    headers: previewHeaders(url),
  });
  if (looksProtected(raw.status, raw.headers)) throw new ProtectedPreviewError(PROTECTED_PREVIEW_MESSAGE);
  const rawCap = extractPage({
    html: raw.body,
    url,
    finalUrl: raw.finalUrl,
    status: raw.status,
    headers: raw.headers,
    ua: "googlebot",
    mode: "raw",
  });
  let rendered: CrawlPage["rendered"];
  try {
    rendered = (
      await renderer.render(url, { signal, origin: new URL(url).origin, headers: previewHeaders(url) })
    ).capture;
  } catch {
    rendered = undefined;
  }
  const u = new URL(url);
  return {
    page: {
      url,
      path: u.pathname,
      depth: 0,
      status: raw.status,
      pageType: u.pathname === "/" ? "home" : "other",
      inboundInternalLinks: 1,
      raw: { ...rawCap, ua: "human" },
      rendered,
      bots: { googlebot: rawCap },
    },
    lcpMs: rendered?.lighthouse?.lcpMs ?? null,
  };
}

/** Share of pixels that differ between the two pages' first screen (0 to 1). */
export async function visualDiff(a: string, b: string): Promise<number> {
  const browser = await chromium.launch({ headless: true });
  try {
    const shot = async (url: string) => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        reducedMotion: "reduce",
        extraHTTPHeaders: previewHeaders(url),
      });
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: "networkidle", timeout: 20_000 }).catch(() => undefined);
      const buf = await page.screenshot({ type: "png" });
      await ctx.close();
      return PNG.sync.read(buf);
    };
    const [pa, pb] = [await shot(a), await shot(b)];
    if (pa.width !== pb.width || pa.height !== pb.height) return 1;
    const diff = pixelmatch(pa.data, pb.data, null, pa.width, pa.height, { threshold: 0.1 });
    return diff / (pa.width * pa.height);
  } finally {
    await browser.close();
  }
}

export async function fetchText(url: string, signal: AbortSignal): Promise<string | null> {
  try {
    const r = await politeFetch(url, { signal, headers: previewHeaders(url) });
    return r.status < 400 ? r.body : null;
  } catch {
    return null;
  }
}
