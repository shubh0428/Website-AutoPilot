// A tiny local website with known problems, used by worker integration tests and e2e free scans.
// Usage: pnpm tsx scripts/fixture-site.ts [port]   (default 4600)
// Known problems: soft 404 (R002), broken link /old-page (R003), GPTBot blocked (R004), /admin/login in the
// sitemap (R006, R031), JS only content on /services (R001), missing alt (R014), "Lorem ipsum" (R025),
// no llms.txt (R018), missing H1 on /about (R012), cut description on /contact (R011).
import { createServer, type Server } from "node:http";

const page = (o: { title: string; description: string; h1?: string; body: string; head?: string }) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${o.title}</title>
<meta name="description" content="${o.description}"><link rel="canonical" href="/">${o.head ?? ""}
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Studio Nord","url":"/"}</script>
</head><body><header><nav><a href="/">Home</a> <a href="/about">About</a> <a href="/services">Services</a> <a href="/blog/first-post">Blog</a> <a href="/contact">Contact</a></nav></header>
<main>${o.h1 ? `<h1>${o.h1}</h1>` : ""}${o.body}</main>
<footer><a href="/privacy">Privacy</a> <a href="/old-page">Old page</a></footer></body></html>`;

const para = (n: number) =>
  Array.from(
    { length: n },
    () =>
      "Studio Nord designs calm homes and small offices in Copenhagen with natural materials and good light.",
  ).join(" ");

const ROUTES: Record<string, { status?: number; type?: string; body: string }> = {
  "/": {
    body: page({
      title: "Studio Nord, interior design in Copenhagen",
      description:
        "Studio Nord designs calm, practical homes and offices in Copenhagen. See our projects, prices and process.",
      h1: "Interior design for calm homes",
      body: `<p>${para(6)}</p><img src="/img/hero.jpg"><img src="/img/team.jpg" alt="The Studio Nord team"><p>Lorem ipsum dolor sit amet.</p>`,
    }),
  },
  "/about": {
    body: page({
      title: "About Studio Nord",
      description:
        "Six designers, one calm studio. Learn who we are and how we work with clients across Copenhagen.",
      body: `<h2>Our story</h2><p>${para(5)}</p>`,
    }),
  },
  "/services": {
    body: page({
      title: "Services and prices",
      description:
        "Full home design, single room makeovers and office fit outs. Fixed fee proposals after a site visit.",
      h1: "Services",
      body: `<div id="app"></div><script>document.getElementById("app").innerHTML = "<p>${para(8)}</p>";</script>`,
    }),
  },
  "/blog/first-post": {
    body: page({
      title: "How we plan a calm living room",
      description:
        "Our five step process for living rooms that feel calm: light, storage, materials, layout and one bold piece.",
      h1: "How we plan a calm living room",
      body: `<p>${para(7)}</p>`,
    }),
  },
  "/contact": {
    body: page({
      title: "Contact",
      description:
        "Book a site visit with Studio Nord, the Copenhagen studio for calm and practical interiors that feel distingui.",
      h1: "Contact us",
      body: `<p>${para(2)}</p>`,
    }),
  },
  "/privacy": {
    body: page({
      title: "Privacy policy",
      description: "How Studio Nord handles your personal data when you contact us or visit the website.",
      h1: "Privacy",
      body: `<p>${para(3)}</p>`,
    }),
  },
  "/robots.txt": {
    type: "text/plain",
    body: "User-agent: *\nAllow: /\n\nUser-agent: GPTBot\nDisallow: /\n\nSitemap: /sitemap.xml\n",
  },
  "/sitemap.xml": {
    type: "application/xml",
    body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["/", "/about", "/services", "/blog/first-post", "/contact", "/admin/login"].map((p) => `<url><loc>ORIGIN${p}</loc></url>`).join("")}</urlset>`,
  },
  "/old-page": {
    status: 404,
    body: page({ title: "Not found", description: "Not found", h1: "Not found", body: "<p>Gone.</p>" }),
  },
  "/llms.txt": { status: 404, type: "text/plain", body: "Not found" },
};

export interface FixtureSite {
  server: Server;
  origin: string;
  /** Every request as "<user agent>|<path>", so tests can prove private paths were never opened. */
  hits: string[];
}

export function startFixtureSite(port = 4600): Promise<FixtureSite> {
  const hits: string[] = [];
  const origin = `http://localhost:${port}`;
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    hits.push(`${req.headers["user-agent"] ?? ""}|${path}`);
    if (path.startsWith("/admin")) {
      res.writeHead(401, { "content-type": "text/plain" });
      res.end("Login required");
      return;
    }
    if (path.startsWith("/img/")) {
      res.writeHead(200, { "content-type": "image/svg+xml" });
      res.end(
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#ccc"/></svg>',
      );
      return;
    }
    const route = ROUTES[path];
    if (!route) {
      // Soft 404: a "not found" page that answers 200.
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        page({
          title: "Studio Nord",
          description: "Studio Nord",
          h1: "Page not found",
          body: "<p>This page does not exist.</p>",
        }),
      );
      return;
    }
    res.writeHead(route.status ?? 200, { "content-type": route.type ?? "text/html; charset=utf-8" });
    res.end(route.body.replaceAll("ORIGIN", origin));
  });
  const ready = Promise.withResolvers<FixtureSite>();
  server.listen(port, () => ready.resolve({ server, origin, hits }));
  server.on("error", ready.reject);
  return ready.promise;
}

if (process.argv[1]?.endsWith("fixture-site.ts")) {
  const port = Number(process.argv[2] ?? 4600);
  const { origin } = await startFixtureSite(port);
  console.info(`Fixture site on ${origin}`);
}
