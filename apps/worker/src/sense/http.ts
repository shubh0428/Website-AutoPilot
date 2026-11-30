// Polite HTTP for Scout and Lens: per host rate limit, timeout, manual redirects with the chain recorded,
// a body size cap and our own user agent (spec section 17). Never requests a private path (isPrivatePath).
import { ourUserAgent } from "@autopilot/core";
import { isPrivatePath } from "@autopilot/rules";
import { AbortError, RetryableError, sleep } from "../runtime/sleep";

export interface FetchResult {
  url: string;
  finalUrl: string;
  status: number;
  headers: Record<string, string>; // lower case keys
  body: string;
  chain: { url: string; status: number }[]; // every hop, the final response included
}

export interface FetchOptions {
  ua?: string;
  method?: "GET" | "HEAD";
  signal?: AbortSignal;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
  /** Read the body only for these content types (default: everything). */
  textOnly?: boolean;
  /** Extra request headers, for example a Vercel preview bypass. Lower case keys. */
  headers?: Record<string, string>;
}

/** Thrown when a URL must never be opened. Not retryable. */
export class BlockedUrlError extends Error {
  override name = "BlockedUrlError";
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 10;

export function isLocalHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

function requestsPerSecond(hostname: string): number {
  if (isLocalHost(hostname)) return Number(process.env.CRAWL_RPS_LOCAL ?? 50);
  const rps = Number(process.env.CRAWL_RPS ?? 1);
  return Number.isFinite(rps) && rps > 0 ? rps : 1;
}

// Next free slot per host (epoch ms). Shared by every fetch in this process.
const nextSlot = new Map<string, number>();

/** Waits for this host's next request slot (1 request per second by default). */
export async function politeWait(url: string, signal?: AbortSignal): Promise<void> {
  const host = new URL(url).host;
  const gap = 1000 / requestsPerSecond(new URL(url).hostname);
  const now = Date.now();
  const slot = Math.max(now, nextSlot.get(host) ?? 0);
  nextSlot.set(host, slot + gap);
  if (slot > now) await sleep(slot - now, signal);
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      chunks.push(value.subarray(0, maxBytes - size));
      await reader.cancel().catch(() => undefined);
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return Buffer.concat(chunks).toString("utf8");
}

const TEXT_TYPE_RE = /text\/|html|xml|json|javascript/i;

/**
 * Fetches one URL as one user agent. Redirects are followed by hand so the chain is recorded;
 * a redirect into a private path stops before that path is requested.
 * Network errors and timeouts throw RetryableError; the kill switch throws AbortError.
 */
export async function politeFetch(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
  const ua = opts.ua ?? ourUserAgent();
  const method = opts.method ?? "GET";
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  if (isPrivatePath(url)) throw new BlockedUrlError("Private paths are never opened");

  const chain: { url: string; status: number }[] = [];
  let current = url;
  for (let hop = 0; ; hop++) {
    if (opts.signal?.aborted) throw new AbortError();
    await politeWait(current, opts.signal);
    const timeout = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetch(current, {
        method,
        redirect: "manual",
        signal,
        headers: {
          "user-agent": ua,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          ...(opts.headers ?? {}),
        },
      });
    } catch (e) {
      if (opts.signal?.aborted) throw new AbortError();
      throw new RetryableError(`Could not reach ${new URL(current).host}: ${(e as Error).message}`);
    }
    chain.push({ url: current, status: res.status });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location && hop < maxRedirects) {
      const next = new URL(location, current).toString();
      // Do not follow into a private path or a non web scheme; report the redirect as the result.
      if (/^https?:/.test(next) && !isPrivatePath(next)) {
        await res.body?.cancel().catch(() => undefined);
        current = next;
        continue;
      }
    }
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    let body = "";
    const type = headers["content-type"] ?? "";
    try {
      if (method === "GET" && (!opts.textOnly || !type || TEXT_TYPE_RE.test(type)))
        body = await readCapped(res, maxBytes);
      else await res.body?.cancel().catch(() => undefined);
    } catch (e) {
      if (opts.signal?.aborted) throw new AbortError();
      throw new RetryableError(`Reading ${new URL(current).host} failed: ${(e as Error).message}`);
    }
    return { url, finalUrl: current, status: res.status, headers, body, chain };
  }
}
