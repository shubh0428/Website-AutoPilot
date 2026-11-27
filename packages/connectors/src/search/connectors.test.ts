// SearchConnector contract tests with mocked HTTP (spec section 28).
import { generateKeyPairSync, createVerify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Ga4Connector, GscConnector, IndexNowConnector, channelFor, type SearchSink } from "./connectors";
import { GoogleAuth, parseServiceAccount, type Fetch } from "./google-auth";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA = {
  client_email: "radar@autopilot.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function fakeGoogle(routes: (c: Call) => unknown): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const raw = init?.body ? String(init.body) : "";
    const body = raw.startsWith("{") ? JSON.parse(raw) : raw;
    const call = { url, method: init?.method ?? "GET", body };
    calls.push(call);
    if (url.includes("oauth2.googleapis.com/token")) {
      const assertion = new URLSearchParams(raw).get("assertion")!;
      const [h, p, s] = assertion.split(".");
      const ok = createVerify("RSA-SHA256")
        .update(`${h}.${p}`)
        .verify(publicKey, Buffer.from(s!, "base64url"));
      if (!ok) return new Response("bad signature", { status: 401 });
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    return Response.json(routes(call) ?? {});
  }) as Fetch;
  return { fetch: f, calls };
}

function memorySink() {
  const s = {
    gsc: [] as unknown[],
    insp: [] as unknown[],
    pings: [] as { urls: string[]; status: string }[],
    ga4: [] as unknown[],
    logs: [] as string[],
  };
  const sink: SearchSink = {
    gscRows: async (_id, rows) => void s.gsc.push(...rows),
    inspections: async (_id, rows) => void s.insp.push(...rows),
    indexNow: async (_id, urls, status) => void s.pings.push({ urls, status }),
    ga4Rows: async (_id, rows) => void s.ga4.push(...rows),
    log: async (_id, m) => void s.logs.push(m),
  };
  return { s, sink };
}

describe("search connectors", () => {
  it("parses service account JSON and signs a valid JWT", async () => {
    expect(parseServiceAccount("not json")).toBeNull();
    expect(parseServiceAccount(JSON.stringify(SA))?.client_email).toBe(SA.client_email);
    const g = fakeGoogle(() => ({}));
    const auth = new GoogleAuth(SA, g.fetch);
    expect(await auth.token("scope")).toBe("tok");
    expect(await auth.token("scope")).toBe("tok");
    expect(g.calls.filter((c) => c.url.includes("token"))).toHaveLength(1); // cached
  });

  it("Search Console: pulls daily rows, resubmits the sitemap and inspects changed URLs", async () => {
    const g = fakeGoogle((c) => {
      if (c.url.endsWith("/searchAnalytics/query")) {
        return {
          rows: [
            {
              keys: ["https://x.example/", "interior designer copenhagen", "dnk", "MOBILE"],
              clicks: 4,
              impressions: 120,
              ctr: 0.033,
              position: 7.2,
            },
          ],
        };
      }
      if (c.url.includes("urlInspection"))
        return {
          inspectionResult: {
            indexStatusResult: {
              verdict: "PASS",
              coverageState: "Submitted and indexed",
              googleCanonical: "https://x.example/",
            },
          },
        };
      return {};
    });
    const { s, sink } = memorySink();
    const gsc = new GscConnector(
      new GoogleAuth(SA, g.fetch),
      "sc-domain:x.example",
      "https://x.example/sitemap.xml",
      sink,
    );
    await gsc.pullDaily("site", "2026-11-25");
    expect(s.gsc).toEqual([
      {
        date: "2026-11-25",
        page: "https://x.example/",
        query: "interior designer copenhagen",
        country: "dnk",
        device: "MOBILE",
        clicks: 4,
        impressions: 120,
        ctr: 0.033,
        position: 7.2,
      },
    ]);
    const q = g.calls.find((c) => c.url.endsWith("/searchAnalytics/query"))!;
    expect(q.url).toContain(encodeURIComponent("sc-domain:x.example"));
    expect(q.body).toMatchObject({
      startDate: "2026-11-25",
      endDate: "2026-11-25",
      dimensions: ["page", "query", "country", "device"],
    });
    await gsc.afterDeploy("site", ["https://x.example/", "https://x.example/about"]);
    expect(
      g.calls.some(
        (c) =>
          c.method === "PUT" &&
          c.url.endsWith(`/sitemaps/${encodeURIComponent("https://x.example/sitemap.xml")}`),
      ),
    ).toBe(true);
    expect(s.insp).toHaveLength(2);
  });

  it("IndexNow: pings only this host's URLs with the key location", async () => {
    const g = fakeGoogle(() => ({}));
    const { s, sink } = memorySink();
    const c = new IndexNowConnector("x.example", "k123", sink, g.fetch);
    await c.afterDeploy("site", ["https://x.example/a", "https://other.example/b"]);
    const call = g.calls[0]!;
    expect(call.url).toBe("https://api.indexnow.org/indexnow");
    expect(call.body).toEqual({
      host: "x.example",
      key: "k123",
      keyLocation: "https://x.example/k123.txt",
      urlList: ["https://x.example/a"],
    });
    expect(s.pings).toEqual([{ urls: ["https://x.example/a"], status: "accepted" }]);
  });

  it("GA4: visits from AI assistants land in their own channel (C06)", async () => {
    expect(channelFor("chatgpt.com", "Referral")).toBe("ai_assistants");
    expect(channelFor("perplexity.ai", "Referral")).toBe("ai_assistants");
    expect(channelFor("google", "Organic Search")).toBe("organic_search");
    const g = fakeGoogle(() => ({
      rows: [
        {
          dimensionValues: [{ value: "chatgpt.com" }, { value: "Referral" }, { value: "/projects" }],
          metricValues: [{ value: "12" }, { value: "1" }],
        },
        {
          dimensionValues: [{ value: "google" }, { value: "Organic Search" }, { value: "/" }],
          metricValues: [{ value: "40" }, { value: "2" }],
        },
      ],
    }));
    const { s, sink } = memorySink();
    await new Ga4Connector(new GoogleAuth(SA, g.fetch), "123", sink).pullDaily("site", "2026-11-25");
    expect(s.ga4).toEqual([
      {
        date: "2026-11-25",
        source: "chatgpt.com",
        channel: "ai_assistants",
        page: "/projects",
        sessions: 12,
        conversions: 1,
      },
      {
        date: "2026-11-25",
        source: "google",
        channel: "organic_search",
        page: "/",
        sessions: 40,
        conversions: 2,
      },
    ]);
  });
});
