import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkScanUrl,
  clientIp,
  ipHash,
  isPrivateIp,
  overScanLimit,
  parseScanUrl,
  turnstileOk,
} from "./scan";

const countRows = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("./supabase/admin", () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ gte: () => countRows() }) }),
    }),
  }),
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("parseScanUrl", () => {
  it("adds https and drops the fragment", () => {
    expect(parseScanUrl("  Example.com/about#team ")).toEqual({ ok: true, url: "https://example.com/about" });
    expect(parseScanUrl("http://shop.example.co.uk")).toEqual({
      ok: true,
      url: "http://shop.example.co.uk/",
    });
  });

  it("rejects empty input, other schemes, credentials and names without a dot", () => {
    for (const bad of [
      "",
      "   ",
      42,
      "ftp://example.com",
      "javascript:alert(1)",
      "https://intranet",
      "a b c",
    ])
      expect(parseScanUrl(bad).ok).toBe(false);
    expect(parseScanUrl("https://user:pw@example.com")).toMatchObject({ ok: false, error: /user name/ });
  });

  it("rejects localhost, private ranges and raw public IPs", () => {
    for (const bad of [
      "http://localhost:4602",
      "http://app.localhost",
      "http://printer.local",
      "http://127.0.0.1",
      "http://10.1.2.3",
      "http://172.20.0.1",
      "http://192.168.1.1",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
    ])
      expect(parseScanUrl(bad)).toMatchObject({ ok: false, error: /public websites/ });
    expect(parseScanUrl("http://8.8.8.8")).toMatchObject({ ok: false, error: /IP address/ });
  });

  it("allows local addresses only with ALLOW_LOCAL_SCANS=1", () => {
    vi.stubEnv("ALLOW_LOCAL_SCANS", "1");
    expect(parseScanUrl("http://localhost:4602")).toEqual({ ok: true, url: "http://localhost:4602/" });
    expect(parseScanUrl("http://127.0.0.1:4602").ok).toBe(true);
  });
});

describe("checkScanUrl", () => {
  it("passes local IP literals through without DNS when local scans are allowed", async () => {
    vi.stubEnv("ALLOW_LOCAL_SCANS", "1");
    await expect(checkScanUrl("http://127.0.0.1:4602")).resolves.toEqual({
      ok: true,
      url: "http://127.0.0.1:4602/",
    });
  });

  it("refuses a name that does not resolve", async () => {
    await expect(checkScanUrl("http://nothing-here.example.invalid")).resolves.toMatchObject({
      ok: false,
      error: /could not find/,
    });
  });
});

describe("isPrivateIp", () => {
  it("flags private, loopback, link local and mapped addresses", () => {
    for (const ip of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "::1",
      "fd00::1",
      "fe80::1",
      "::ffff:10.0.0.1",
      "224.0.0.1",
    ])
      expect(isPrivateIp(ip)).toBe(true);
  });

  it("leaves public addresses and names alone", () => {
    for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "example.com"])
      expect(isPrivateIp(ip)).toBe(false);
  });
});

describe("clientIp and ipHash", () => {
  it("takes the first forwarded address", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.5, 10.0.0.1" }))).toBe("203.0.113.5");
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers())).toBe("unknown");
  });

  it("hashes with the salt and never returns the IP", () => {
    const plain = ipHash("203.0.113.5");
    expect(plain).toMatch(/^[0-9a-f]{64}$/);
    expect(plain).not.toContain("203");
    vi.stubEnv("FREE_SCAN_SALT", "other");
    expect(ipHash("203.0.113.5")).not.toBe(plain);
  });
});

describe("overScanLimit", () => {
  beforeEach(() => countRows.mockReset());

  it("allows 4 scans in a day and blocks the 6th request", async () => {
    countRows.mockResolvedValue({ count: 4, error: null });
    await expect(overScanLimit("h")).resolves.toBe(false);
    countRows.mockResolvedValue({ count: 5, error: null });
    await expect(overScanLimit("h")).resolves.toBe(true);
  });

  it("fails loudly when the count query fails", async () => {
    countRows.mockResolvedValue({ count: null, error: { message: "boom" } });
    await expect(overScanLimit("h")).rejects.toThrow(/boom/);
  });
});

describe("turnstileOk", () => {
  it("passes when no secret is set", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    await expect(turnstileOk(undefined, "203.0.113.5")).resolves.toBe(true);
  });

  it("requires a token and asks Cloudflare when a secret is set", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "secret");
    await expect(turnstileOk(undefined, "203.0.113.5")).resolves.toBe(false);
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true })));
    vi.stubGlobal("fetch", fetchMock);
    await expect(turnstileOk("tok", "203.0.113.5")).resolves.toBe(true);
    const body = fetchMock.mock.calls[0]![1].body as URLSearchParams;
    expect(body.get("response")).toBe("tok");
    expect(body.get("remoteip")).toBe("203.0.113.5");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false })));
    await expect(turnstileOk("tok", "203.0.113.5")).resolves.toBe(false);
  });
});
