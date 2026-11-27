import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EdgeConfigError,
  emptyEdgeConfig,
  generateWorkerSource,
  handle,
  validateEdgeConfig,
  type EdgeConfig,
  type EdgeEnv,
} from "./worker-script";

const ORIGIN = "https://studio-nord.base44.app";
const SHELL =
  '<!doctype html><html><head><meta charset="utf-8"><title>Studio Nord</title><meta name="description" content="old"><link rel="canonical" href="https://old.test/"></head><body><svg><title>icon</title></svg><div id="root"></div></body></html>';

function config(edit: (c: EdgeConfig) => void = () => {}): EdgeConfig {
  const c = emptyEdgeConfig(ORIGIN);
  edit(c);
  return c;
}

interface OriginCall {
  url: string;
  method: string;
  headers: Headers;
  redirect: Request["redirect"];
  body: string;
}

function env(
  cfg: EdgeConfig,
  opts: {
    snapshots?: Record<string, string>;
    failSnapshots?: boolean;
    reply?: (req: Request) => Response;
  } = {},
) {
  const calls: OriginCall[] = [];
  const e: EdgeEnv = {
    config: cfg,
    snapshots:
      opts.snapshots || opts.failSnapshots
        ? {
            get: async (k) => {
              if (opts.failSnapshots) throw new Error("KV down");
              return opts.snapshots?.[k] ?? null;
            },
          }
        : null,
    fetchOrigin: async (req) => {
      calls.push({
        url: req.url,
        method: req.method,
        headers: req.headers,
        redirect: req.redirect,
        body: req.method === "GET" || req.method === "HEAD" ? "" : await req.text(),
      });
      return (
        opts.reply?.(req) ??
        new Response(SHELL, {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-length": String(SHELL.length),
            etag: '"abc"',
          },
        })
      );
    },
  };
  return { env: e, calls };
}

const get = (path: string, init?: RequestInit) => new Request(`https://studio-nord.com${path}`, init);

describe("edge handle(): files and redirects", () => {
  it("serves robots.txt, llms.txt and sitemap.xml from the config without calling the origin", async () => {
    const cfg = config((c) => {
      c.rules.robotsTxt = "User-agent: *\nAllow: /\n";
      c.rules.llmsTxt = "# Studio Nord\n";
      c.rules.sitemapXml =
        '<?xml version="1.0"?><urlset><url><loc>https://studio-nord.com/</loc></url></urlset>';
    });
    const { env: e, calls } = env(cfg);
    const robots = await handle(get("/robots.txt"), e);
    expect(robots.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await robots.text()).toBe("User-agent: *\nAllow: /\n");
    expect(await (await handle(get("/llms.txt"), e)).text()).toBe("# Studio Nord\n");
    const sm = await handle(get("/sitemap.xml"), e);
    expect(sm.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(await sm.text()).toContain("<urlset>");
    const head = await handle(get("/llms.txt", { method: "HEAD" }), e);
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(calls).toHaveLength(0);
  });

  it("passes files it does not manage through to the origin", async () => {
    const { env: e, calls } = env(config(), {
      reply: () => new Response("origin robots", { headers: { "content-type": "text/plain" } }),
    });
    expect(await (await handle(get("/robots.txt"), e)).text()).toBe("origin robots");
    expect(calls[0]?.url).toBe(`${ORIGIN}/robots.txt`);
  });

  it("redirects with the configured status, keeps the query and normalises trailing slashes", async () => {
    const cfg = config((c) => {
      c.rules.redirects = [
        { from: "/old-page", to: "/new-page", status: 301 },
        { from: "/temp", to: "https://elsewhere.test/x?y=1", status: 302 },
      ];
    });
    const { env: e, calls } = env(cfg);
    const r = await handle(get("/old-page/?ref=a"), e);
    expect(r.status).toBe(301);
    expect(r.headers.get("location")).toBe("https://studio-nord.com/new-page?ref=a");
    const r2 = await handle(get("/temp?z=2"), e);
    expect(r2.status).toBe(302);
    expect(r2.headers.get("location")).toBe("https://elsewhere.test/x?y=1");
    expect(calls).toHaveLength(0);
  });

  it("sends non read requests straight to the origin with their body, never applying rules", async () => {
    const cfg = config((c) => {
      c.rules.redirects = [{ from: "/form", to: "/thanks", status: 301 }];
    });
    const { env: e, calls } = env(cfg, { reply: () => new Response("posted", { status: 201 }) });
    const r = await handle(
      get("/form?x=1", {
        method: "POST",
        body: "name=Ada",
        headers: { "content-type": "application/x-www-form-urlencoded" },
      }),
      e,
    );
    expect(r.status).toBe(201);
    expect(calls[0]).toMatchObject({ url: `${ORIGIN}/form?x=1`, method: "POST", body: "name=Ada" });
  });

  it("rewrites the request to the origin host, drops the Host header and does not follow origin redirects", async () => {
    const { env: e, calls } = env(config(), {
      reply: () => new Response(null, { status: 302, headers: { location: "/login" } }),
    });
    const r = await handle(
      get("/a/b?c=d", { headers: { host: "studio-nord.com", "accept-language": "nb" } }),
      e,
    );
    expect(r.status).toBe(302);
    expect(calls[0]?.url).toBe(`${ORIGIN}/a/b?c=d`);
    expect(calls[0]?.headers.get("host")).toBeNull();
    expect(calls[0]?.headers.get("accept-language")).toBe("nb");
    expect(calls[0]?.redirect).toBe("manual");
  });
});

describe("edge handle(): head rewriting", () => {
  const withHead = config((c) => {
    c.rules.headInjections["/"] = {
      title: "Studio Nord | Interior design in Oslo",
      metaDescription: 'Calm "interiors" & kitchens',
      canonical: "https://studio-nord.com/",
      jsonLd: [
        {
          id: "org",
          data: { "@type": "Organization", name: "Studio Nord", note: "</script><script>alert(1)</script>" },
        },
      ],
    };
  });

  it("replaces title, description and canonical in the head and appends JSON-LD", async () => {
    const { env: e } = env(withHead);
    const r = await handle(get("/"), e);
    const html = await r.text();
    expect(r.headers.get("x-autopilot-edge")).toBe("inject");
    expect(r.headers.get("content-length")).toBeNull();
    expect(r.headers.get("etag")).toBeNull();
    expect(html.match(/<title>/g)).toHaveLength(2); // the head title plus the untouched svg title in the body
    expect(html).toContain("<title>Studio Nord | Interior design in Oslo</title>");
    expect(html).toContain("<svg><title>icon</title></svg>");
    expect(html).toContain('<meta name="description" content="Calm &quot;interiors&quot; &amp; kitchens">');
    expect(html).not.toContain('content="old"');
    expect(html).toContain('<link rel="canonical" href="https://studio-nord.com/">');
    expect(html).not.toContain("old.test");
    const ld = /<script type="application\/ld\+json" data-autopilot-jsonld="org">([\s\S]*?)<\/script>/.exec(
      html,
    );
    expect(ld).not.toBeNull();
    expect(JSON.parse(ld![1]!)).toMatchObject({
      name: "Studio Nord",
      note: "</script><script>alert(1)</script>",
    });
    expect(html).not.toContain("<script>alert(1)");
    expect(html.indexOf("data-autopilot-jsonld")).toBeLessThan(html.indexOf("</head>"));
  });

  it("inserts missing tags, replaces an existing block with the same id and keeps $ patterns literal", async () => {
    const page =
      '<html><head><script type="application/ld+json" data-autopilot-jsonld="org">{"old":true}</script></head><body>x</body></html>';
    const cfg = config((c) => {
      c.rules.headInjections["/pricing"] = {
        title: "Plans from $& $1",
        jsonLd: [{ id: "org", data: { new: true } }],
      };
    });
    const { env: e } = env(cfg, {
      reply: () => new Response(page, { headers: { "content-type": "text/html" } }),
    });
    const html = await (await handle(get("/pricing/"), e)).text();
    expect(html).toBe(
      '<html><head><script type="application/ld+json" data-autopilot-jsonld="org">{"new":true}</script><title>Plans from $&amp; $1</title></head><body>x</body></html>',
    );
  });

  it("adds a head to documents that have none", async () => {
    const cfg = config((c) => {
      c.rules.headInjections["/"] = { title: "T" };
    });
    const { env: e } = env(cfg, {
      reply: () =>
        new Response("<html lang=en><p>hi</p></html>", { headers: { "content-type": "text/html" } }),
    });
    expect(await (await handle(get("/"), e)).text()).toBe(
      "<html lang=en><head><title>T</title></head><p>hi</p></html>",
    );
  });

  it("leaves non HTML, non 200 and unconfigured responses exactly as the origin sent them", async () => {
    const json = new Response('{"a":1}', { headers: { "content-type": "application/json" } });
    expect(await handle(get("/"), env(withHead, { reply: () => json }).env)).toBe(json);
    const missing = new Response("<html><head></head></html>", {
      status: 404,
      headers: { "content-type": "text/html" },
    });
    expect(await handle(get("/"), env(withHead, { reply: () => missing }).env)).toBe(missing);
    const other = new Response(SHELL, { headers: { "content-type": "text/html" } });
    expect(await handle(get("/about"), env(withHead, { reply: () => other }).env)).toBe(other);
  });

  it("answers HEAD for injected pages without a body", async () => {
    const r = await handle(get("/", { method: "HEAD" }), env(withHead).env);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(await r.text()).toBe("");
  });

  it("fails open to the origin when the rules are broken", async () => {
    const broken = config();
    Object.assign(broken.rules, { redirects: null });
    const r = await handle(get("/"), env(broken).env);
    expect(await r.text()).toBe(SHELL);
  });
});

describe("edge handle(): prerender (no cloaking)", () => {
  const SNAP =
    "<!doctype html><html><head><title>About</title></head><body><main><h1>About us</h1></main></body></html>";
  const cfg = config((c) => {
    c.rules.prerender = { enabled: true, paths: ["/about"], snapshotKeyPrefix: "snap/r1/" };
    c.rules.headInjections["/about"] = { metaDescription: "Six designers in Oslo" };
  });
  const agents = [
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
    "",
  ];

  it("serves the same snapshot, with head changes, to bots and humans alike", async () => {
    const bodies = new Set<string>();
    for (const ua of agents) {
      const { env: e, calls } = env(cfg, { snapshots: { "snap/r1/about": SNAP, "snap/r1//about": "wrong" } });
      const r = await handle(get("/about/", { headers: ua ? { "user-agent": ua } : {} }), e);
      expect(r.headers.get("x-autopilot-edge")).toBe("prerender");
      bodies.add(await r.text());
      expect(calls).toHaveLength(0);
    }
    expect(bodies.size).toBe(1);
    const [body] = [...bodies];
    expect(body).toContain("<h1>About us</h1>");
    expect(body).toContain('<meta name="description" content="Six designers in Oslo">');
  });

  it("uses prefix plus normalised path as the key", async () => {
    const { env: e } = env(cfg, { snapshots: { "snap/r1/about": "X" } });
    expect(await (await handle(get("/about"), e)).text()).toMatch(/>X$/);
    const { env: e2 } = env(cfg, { snapshots: { "snap/r1//about": "Y" } });
    expect(await (await handle(get("/about"), e2)).text()).not.toContain("Y");
  });

  it("falls back to the origin when the snapshot is missing, the store fails or prerender is off", async () => {
    for (const [c, opts] of [
      [cfg, { snapshots: {} }],
      [cfg, { failSnapshots: true }],
      [
        config(
          (x) =>
            void (x.rules.prerender = { enabled: false, paths: ["/about"], snapshotKeyPrefix: "snap/r1/" }),
        ),
        { snapshots: { "snap/r1/about": SNAP } },
      ],
      [cfg, {}],
    ] as const) {
      const { env: e, calls } = env(c, opts);
      const html = await (await handle(get("/about"), e)).text();
      expect(html).not.toContain("<h1>About us</h1>");
      expect(calls).toHaveLength(1);
    }
  });

  it("serves only listed paths from snapshots", async () => {
    const { env: e, calls } = env(cfg, { snapshots: { "snap/r1/": SNAP, "snap/r1/contact": SNAP } });
    await handle(get("/contact"), e);
    expect(calls).toHaveLength(1);
  });
});

describe("edge config validation and Worker generation", () => {
  it("rejects private paths in the sitemap, llms.txt, redirects, head changes and prerender list", () => {
    const sitemap = config((c) => {
      c.rules.sitemapXml =
        "<urlset><url><loc>https://studio-nord.com/</loc></url><url><loc>https://studio-nord.com/admin/leads</loc></url></urlset>";
    });
    expect(() => generateWorkerSource(sitemap)).toThrow(EdgeConfigError);
    expect(validateEdgeConfig(sitemap).join(" ")).toMatch(
      /sitemap lists private addresses \(https:\/\/studio-nord.com\/admin\/leads\)/,
    );

    const llmsMd = config((c) => {
      c.rules.llmsTxt = "# Studio Nord\n- [Projects](/projects)\n- [Team area](/login)\n";
    });
    expect(validateEdgeConfig(llmsMd).join(" ")).toMatch(/llms.txt lists private addresses \(\/login\)/);
    const llmsBare = config((c) => {
      c.rules.llmsTxt = "See https://studio-nord.com/dashboard for more.";
    });
    expect(validateEdgeConfig(llmsBare)).toHaveLength(1);

    const others = config((c) => {
      c.rules.redirects = [{ from: "/admin", to: "/", status: 301 }];
      c.rules.headInjections["/wp-admin"] = { title: "x" };
      c.rules.prerender.paths = ["/account"];
    });
    const problems = validateEdgeConfig(others).join(" ");
    expect(problems).toContain("redirect list lists private");
    expect(problems).toContain("head change list lists private");
    expect(problems).toContain("prerender list lists private");
  });

  it("rejects loops, chains, bad statuses, bad ids and unnormalised paths", () => {
    const c = config((x) => {
      x.rules.redirects = [
        { from: "/a", to: "/a/", status: 301 },
        { from: "/b", to: "/c", status: 301 },
        { from: "/c", to: "/d", status: 301 },
        { from: "/e", to: "javascript:alert(1)", status: 301 },
        { from: "/f", to: "/g", status: 200 as 301 },
      ];
      x.rules.headInjections["/about/"] = { canonical: "/relative", jsonLd: [{ id: "bad id", data: {} }] };
    });
    const p = validateEdgeConfig(c).join(" ");
    expect(p).toContain("/a points at itself");
    expect(p).toContain("leads to another redirect");
    expect(p).toContain("javascript:alert(1) must be a path");
    expect(p).toContain("unsupported status 200");
    expect(p).toContain("normalised path");
    expect(p).toContain("full http or https address");
    expect(p).toContain("bad id may use only");
    expect(validateEdgeConfig(config())).toEqual([]);
  });

  describe("generated module", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("is an ES module Worker that behaves exactly like handle() and never reads the User-Agent", async () => {
      const cfg = config((c) => {
        c.revision = 4;
        c.rules.llmsTxt = "# Studio Nord\n- [About](/about)\n";
        c.rules.redirects = [{ from: "/old", to: "/about", status: 308 }];
        c.rules.headInjections["/"] = {
          title: "Home",
          jsonLd: [{ id: "org", data: { "@type": "Organization" } }],
        };
        c.rules.prerender = { enabled: true, paths: ["/about"], snapshotKeyPrefix: "s/" };
      });
      const source = generateWorkerSource(cfg);
      expect(source).toMatch(/export default \{\s+async fetch\(request, env\)/);
      expect(source).toContain("revision 4");
      expect(source).not.toMatch(/user-agent/i);
      expect(source).not.toMatch(/[\u2013\u2014]/);

      const originFetch = vi.fn(async (req: Request) => {
        expect(new URL(req.url).origin).toBe(ORIGIN);
        return new Response(SHELL, { headers: { "content-type": "text/html" } });
      });
      vi.stubGlobal("fetch", originFetch);
      const mod = (await import(
        /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`
      )) as {
        default: { fetch(r: Request, env: unknown): Promise<Response> };
      };
      const store = {
        get: async (k: string) => (k === "s/about" ? "<html><head></head><body>snap</body></html>" : null),
      };
      for (const path of ["/", "/about", "/old?q=1", "/llms.txt", "/missing"]) {
        const fromWorker = await mod.default.fetch(get(path), { SNAPSHOTS: store });
        const fromHandle = await handle(get(path), {
          config: cfg,
          snapshots: store,
          fetchOrigin: (r) => originFetch(r),
        });
        expect(fromWorker.status, path).toBe(fromHandle.status);
        expect(fromWorker.headers.get("location"), path).toBe(fromHandle.headers.get("location"));
        expect(await fromWorker.text(), path).toBe(await fromHandle.text());
      }
    });

    it("refuses sources over the Worker size limit", () => {
      const big = config((c) => {
        c.rules.llmsTxt = "x".repeat(3 * 1024 * 1024);
      });
      expect(() => generateWorkerSource(big)).toThrow(/over the 3 MB Worker limit/);
    });
  });
});
