import { describe, expect, it } from "vitest";
import type { ChangeRequest } from "@autopilot/core";
import { siteConnectorContract } from "../contract.testkit";
import { CloudflareClient } from "./cloudflare";
import { EdgeConnector, mergeEdgeConfig, type EdgeConfigChange, type EdgeLiveRef } from "./connector";
import { startEdgeSandbox, type EdgeSandbox } from "./sandbox";
import { EdgeConfigError, emptyEdgeConfig } from "./worker-script";

const MARKER = "Marker-edge-9c1f";

function change(payload: EdgeConfigChange, title = "Add business schema to the home page"): ChangeRequest {
  return {
    siteId: "site-1",
    issueId: "issue-1",
    agent: "Marker",
    tier: "green",
    titlePlain: title,
    whyPlain: "Search engines and AI assistants could not tell what the business is.",
    evidence: { urls: ["https://studio-nord.test/"], verified: true },
    kind: "edge_config",
    payload,
  };
}

const schemaChange = change({
  headInjections: {
    "/": {
      title: "Studio Nord | Interior design in Oslo",
      jsonLd: [
        {
          id: "org",
          data: {
            "@context": "https://schema.org",
            "@type": "Organization",
            name: "Studio Nord",
            description: MARKER,
          },
        },
      ],
    },
  },
});

function connectorFor(sb: EdgeSandbox, token?: string) {
  const cloudflare = token
    ? new CloudflareClient({
        accountId: sb.accountId,
        zoneId: sb.zoneId,
        apiToken: token,
        baseUrl: sb.apiBase,
      })
    : sb.client();
  return new EdgeConnector({
    cloudflare,
    scriptName: sb.scriptName,
    routePattern: sb.routePattern,
    origin: sb.originUrl,
    liveOrigin: sb.liveOrigin,
    kvNamespaceId: sb.kvNamespaceId,
  });
}

const live = (sb: EdgeSandbox, path: string, init?: RequestInit) =>
  fetch(new URL(path, sb.liveOrigin), { redirect: "manual", ...init });
const direct = (sb: EdgeSandbox, path: string) => fetch(new URL(path, sb.originUrl));

async function withSandbox(fn: (sb: EdgeSandbox, c: EdgeConnector) => Promise<void>) {
  const sb = await startEdgeSandbox();
  try {
    await fn(sb, connectorFor(sb));
  } finally {
    await sb.close();
  }
}

siteConnectorContract("Edge layer (Cloudflare Worker sandbox)", async () => {
  const sb = await startEdgeSandbox();
  return {
    connector: connectorFor(sb),
    change: schemaChange,
    path: "/",
    marker: MARKER,
    liveOrigin: sb.liveOrigin,
    readLive: async (p) => (await live(sb, p)).text(),
    cleanup: () => sb.close(),
  };
});

describe("Edge layer connector", () => {
  it("drafts as an unrouted version with its own preview, then publishes through a deployment and route", async () => {
    await withSandbox(async (sb, c) => {
      const draft = await c.applyChange(schemaChange);
      const script = sb.state.scripts.get(sb.scriptName)!;
      expect(script.versions).toHaveLength(2); // pass through baseline plus the draft
      expect(script.previewsEnabled).toBe(true);
      expect(script.workersDevEnabled).toBe(false);
      expect(sb.state.routes.size).toBe(0);
      expect(script.versions[1]?.annotations["workers/message"]).toContain("Add business schema");
      expect(draft.previewUrl).toBe(script.versions[1]?.previewUrl);

      const { liveRef, deployId } = await c.publish(draft.draftRef);
      const ref = JSON.parse(liveRef) as EdgeLiveRef;
      expect(ref).toEqual({
        versionId: draft.draftRef,
        previousVersionId: script.versions[0]?.id,
        routeWasActive: false,
      });
      expect(script.deployments[0]?.id).toBe(deployId);
      expect([...sb.state.routes.values()]).toEqual([
        expect.objectContaining({ pattern: sb.routePattern, script: sb.scriptName }),
      ]);
      const html = await (await live(sb, "/")).text();
      expect(html).toContain("<title>Studio Nord | Interior design in Oslo</title>");
      expect(html).toContain(MARKER);
    });
  });

  it("disable() restores the origin response byte for byte", async () => {
    await withSandbox(async (sb, c) => {
      const before: Record<string, { body: Buffer; type: string | null }> = {};
      for (const p of ["/", "/about", "/robots.txt", "/assets/index-4f2a.js"]) {
        const r = await direct(sb, p);
        before[p] = { body: Buffer.from(await r.arrayBuffer()), type: r.headers.get("content-type") };
      }
      const draft = await c.applyChange(
        change({
          ...(schemaChange.payload as EdgeConfigChange),
          robotsTxt: "User-agent: *\nAllow: /\nSitemap: https://studio-nord.test/sitemap.xml\n",
        }),
      );
      await c.publish(draft.draftRef);
      expect(await (await live(sb, "/robots.txt")).text()).toContain("Sitemap:");

      await c.disable();
      expect(sb.state.routes.size).toBe(0);
      for (const [p, want] of Object.entries(before)) {
        const r = await live(sb, p);
        expect(Buffer.from(await r.arrayBuffer()).equals(want.body), p).toBe(true);
        expect(r.headers.get("content-type")).toBe(want.type);
        expect(r.headers.get("x-autopilot-edge")).toBeNull();
      }
      await c.disable(); // safe to press twice
    });
  });

  it("serves the same prerendered body to bots and humans", async () => {
    await withSandbox(async (sb, c) => {
      const snapshot = sb.renderedHtml("/about");
      const draft = await c.applyChange(
        change(
          { prerender: { enabled: true, paths: ["/about"] }, snapshots: { "/about": snapshot } },
          "Serve the full about page",
        ),
      );
      expect(await (await live(sb, "/about")).text()).not.toContain("<h1>About us</h1>"); // draft snapshots never reach live
      expect(await (await fetch(new URL("/about", draft.previewUrl))).text()).toContain("<h1>About us</h1>");
      await c.publish(draft.draftRef);

      const agents = [
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)",
        "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      ];
      const bodies = await Promise.all(
        agents.map(async (ua) => (await live(sb, "/about", { headers: { "user-agent": ua } })).text()),
      );
      expect(new Set(bodies).size).toBe(1);
      expect(bodies[0]).toBe(snapshot);
      // Paths not on the list still come from the origin for everyone.
      expect(await (await live(sb, "/projects")).text()).not.toContain("Recent projects");
    });
  });

  it("keeps earlier snapshots in new versions and rolls back to exactly the previous version", async () => {
    await withSandbox(async (sb, c) => {
      const first = await c.applyChange(
        change({
          prerender: { enabled: true, paths: ["/about"] },
          snapshots: { "/about": sb.renderedHtml("/about") },
        }),
      );
      await c.publish(first.draftRef);
      const second = await c.applyChange(
        change({
          prerender: { paths: ["/about", "/projects"] },
          snapshots: { "/projects": sb.renderedHtml("/projects") },
          llmsTxt: `# Studio Nord\n${MARKER}\n`,
        }),
      );
      const secondLive = await c.publish(second.draftRef);
      expect(JSON.parse(secondLive.liveRef)).toMatchObject({
        previousVersionId: first.draftRef,
        routeWasActive: true,
      });
      expect(await (await live(sb, "/about")).text()).toContain("<h1>About us</h1>");
      expect(await (await live(sb, "/projects")).text()).toContain("<h1>Recent projects</h1>");
      expect(await (await live(sb, "/llms.txt")).text()).toContain(MARKER);

      await c.rollback(secondLive.liveRef);
      expect(sb.state.routes.size).toBe(1);
      expect(sb.state.scripts.get(sb.scriptName)?.deployments[0]?.versions).toEqual([
        { version_id: first.draftRef, percentage: 100 },
      ]);
      expect(await (await live(sb, "/about")).text()).toContain("<h1>About us</h1>");
      expect(await (await live(sb, "/projects")).text()).not.toContain("<h1>Recent projects</h1>");
      expect(await (await live(sb, "/llms.txt")).text()).not.toContain(MARKER);
    });
  });

  it("serves redirects live once published", async () => {
    await withSandbox(async (sb, c) => {
      const d = await c.applyChange(
        change(
          { redirects: [{ from: "/old-projects", to: "/projects", status: 301 }] },
          "Redirect a broken link",
        ),
      );
      expect((await live(sb, "/old-projects")).status).toBe(200);
      await c.publish(d.draftRef);
      const r = await live(sb, "/old-projects?utm=x");
      expect(r.status).toBe(301);
      expect(r.headers.get("location")).toBe(`${sb.liveOrigin}/projects?utm=x`);
    });
  });

  it("rejects private paths in the sitemap and llms.txt before anything is uploaded", async () => {
    await withSandbox(async (sb, c) => {
      await c.applyChange(schemaChange); // creates the script
      const versions = () => sb.state.scripts.get(sb.scriptName)!.versions.length;
      const kvKeys = () => sb.state.kv.get(sb.kvNamespaceId)!.size;
      const n = versions();
      const k = kvKeys();
      const sitemap = `<?xml version="1.0"?><urlset><url><loc>${sb.liveOrigin}/</loc></url><url><loc>${sb.liveOrigin}/admin/leads</loc></url></urlset>`;
      await expect(c.applyChange(change({ sitemapXml: sitemap }))).rejects.toThrow(
        /sitemap lists private addresses/,
      );
      await expect(c.applyChange(change({ llmsTxt: "# Studio Nord\n- [Leads](/leads)\n" }))).rejects.toThrow(
        /llms.txt lists private addresses/,
      );
      await expect(
        c.applyChange(
          change({
            prerender: { enabled: true, paths: ["/login"] },
            snapshots: { "/login": "<html></html>" },
          }),
        ),
      ).rejects.toBeInstanceOf(EdgeConfigError);
      expect(versions()).toBe(n);
      expect(kvKeys()).toBe(k);
    });
  });

  it("rejects unknown settings, origin changes, other change kinds and stray snapshots", async () => {
    await withSandbox(async (_sb, c) => {
      await expect(
        c.applyChange(change({ origin: "https://evil.test" } as EdgeConfigChange)),
      ).rejects.toThrow(/origin cannot be changed/);
      await expect(c.applyChange({ ...schemaChange, kind: "code" })).rejects.toThrow(
        /cannot apply code changes/,
      );
      await expect(c.applyChange(change({ snapshots: { "/about": "<html></html>" } }))).rejects.toThrow(
        /not on the prerender list/,
      );
    });
  });

  it("reports plain English health problems without leaking the token", async () => {
    const sb = await startEdgeSandbox();
    try {
      const health = await connectorFor(sb, "wrong-token-123").healthCheck();
      expect(health.ok).toBe(false);
      expect(health.problems[0]).toMatch(
        /Cloudflare account: Reading the workers.dev subdomain failed: Cloudflare answered 403: Authentication error/,
      );
      expect(health.problems.join(" ")).not.toContain("wrong-token-123");
      expect(health.problems.join(" ")).toContain("missing a permission");
    } finally {
      await sb.close();
    }
  });
});

describe("mergeEdgeConfig", () => {
  it("merges, replaces by key and removes with null", () => {
    let cfg = emptyEdgeConfig("https://o.test");
    cfg = mergeEdgeConfig(cfg, {
      robotsTxt: "a",
      redirects: [{ from: "/x", to: "/y", status: 301 }],
      headInjections: {
        "/p/": {
          title: "T",
          jsonLd: [
            { id: "a", data: { n: 1 } },
            { id: "b", data: { n: 2 } },
          ],
        },
      },
    });
    expect(cfg.revision).toBe(1);
    cfg = mergeEdgeConfig(cfg, {
      robotsTxt: null,
      redirects: [{ from: "/x/", to: "/z", status: 302 }],
      headInjections: {
        "/p": {
          title: null,
          metaDescription: "D",
          jsonLd: [{ id: "a", data: { n: 3 } }],
          removeJsonLd: ["b"],
        },
      },
    });
    expect(cfg.revision).toBe(2);
    expect(cfg.rules.robotsTxt).toBeUndefined();
    expect(cfg.rules.redirects).toEqual([{ from: "/x/", to: "/z", status: 302 }]);
    expect(cfg.rules.headInjections).toEqual({
      "/p": { metaDescription: "D", jsonLd: [{ id: "a", data: { n: 3 } }] },
    });
    cfg = mergeEdgeConfig(cfg, { headInjections: { "/p": null }, removeRedirects: ["/x"] });
    expect(cfg.rules.headInjections).toEqual({});
    expect(cfg.rules.redirects).toEqual([]);
  });
});
