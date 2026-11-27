import "server-only";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { FREE_SCAN } from "@autopilot/core";
import { supabaseAdmin } from "./supabase/admin";

// Free scan guards (spec section 24): URL checks, IP hash rate limit and the optional Turnstile check.

const DAY_MS = 24 * 60 * 60 * 1000;

/** Tests and local development scan the fixture site on localhost. Never set in production. */
const allowLocal = () => process.env.ALLOW_LOCAL_SCANS === "1";

export type UrlCheck = { ok: true; url: string } | { ok: false; error: string };

function ipv4Private(ip: string): boolean {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** True for loopback, private, link local, carrier grade NAT, multicast and reserved addresses. */
export function isPrivateIp(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const kind = isIP(bare);
  if (kind === 4) return ipv4Private(bare);
  if (kind !== 6) return false;
  const mapped = bare.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Private(mapped[1]!);
  if (bare.startsWith("::ffff:")) return true; // mapped IPv4 in hex form: never a public website
  return (
    bare === "::" ||
    bare === "::1" ||
    /^f[cd]/.test(bare) ||
    /^fe[89ab]/.test(bare) ||
    bare.startsWith("ff") ||
    bare.startsWith("64:ff9b:") ||
    bare.startsWith("2001:db8")
  );
}

/** Normalises and checks a scan address without touching the network. */
export function parseScanUrl(input: unknown): UrlCheck {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return { ok: false, error: "Paste your website address, for example example.com." };
  if (raw.length > 2048) return { ok: false, error: "That address is too long." };
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { ok: false, error: "That does not look like a website address. Try example.com." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:")
    return { ok: false, error: "Only website addresses that start with http or https can be scanned." };
  if (u.username || u.password)
    return { ok: false, error: "Remove the user name and password from the address, then try again." };
  const host = u.hostname.toLowerCase();
  const local =
    host === "localhost" || /\.(localhost|local|internal|lan|home\.arpa)$/.test(host) || isPrivateIp(host);
  if (local && !allowLocal())
    return { ok: false, error: "We can only scan public websites, not local or private network addresses." };
  if (!local && !host.includes("."))
    return { ok: false, error: "That does not look like a website address. Try example.com." };
  if (!local && isIP(host.replace(/^\[|\]$/g, "")))
    return { ok: false, error: "Use the website's name, such as example.com, rather than its IP address." };
  u.hash = "";
  return { ok: true, url: u.toString() };
}

/** Full check: the address must also resolve, and only to public addresses. */
export async function checkScanUrl(input: unknown): Promise<UrlCheck> {
  const parsed = parseScanUrl(input);
  if (!parsed.ok) return parsed;
  const host = new URL(parsed.url).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return parsed; // only reachable here for local addresses with ALLOW_LOCAL_SCANS=1
  let addresses: { address: string }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    return { ok: false, error: "We could not find that website. Check the spelling of the address." };
  }
  if (!allowLocal() && (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))))
    return { ok: false, error: "We can only scan public websites, not local or private network addresses." };
  return parsed;
}

/** The visitor's IP from the proxy headers. Only its salted hash is ever stored. */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || "unknown";
}

export function ipHash(ip: string): string {
  const salt = process.env.FREE_SCAN_SALT || "autopilot-core-free-scan";
  return createHash("sha256")
    .update(ip + salt)
    .digest("hex");
}

/**
 * Free scans per network per day: 5 (spec section 24). FREE_SCAN_PER_IP_PER_DAY overrides it for local
 * testing only (scripts/demo-up.sh sets 50); production leaves it unset.
 */
export const scanLimitPerDay = () => Number(process.env.FREE_SCAN_PER_IP_PER_DAY) || FREE_SCAN.perIpPerDay;

/** True when this IP hash already started the daily allowance of free scans. */
export async function overScanLimit(hash: string): Promise<boolean> {
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const { count, error } = await supabaseAdmin()
    .from("free_scans")
    .select("id", { count: "exact", head: true })
    .eq("ip_hash", hash)
    .gte("created_at", since);
  if (error) throw new Error(`free scan rate limit lookup failed: ${error.message}`);
  return (count ?? 0) >= scanLimitPerDay();
}

/** Cloudflare Turnstile check. Passes when TURNSTILE_SECRET_KEY is not set. */
export async function turnstileOk(token: unknown, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== "string" || !token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip !== "unknown") body.set("remoteip", ip);
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(8000),
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}
