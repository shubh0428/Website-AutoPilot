// RichKey baseline fixture (spec section 3 and appendix A, audit of 27 Nov 2026).
// Reconstructed from the audit numbers, not a copy of richkey.ae. Used only as a regression
// fixture; RichKey's live site is never changed or scanned by tests.
import type { CrawlPage, CrawlResult } from "@autopilot/core";
import { countWords } from "@autopilot/core";
import { visibleText } from "../extract";
import { makeCrawl, makePage } from "../testing";

export const RICHKEY_URL = "https://richkey.ae/";
const O = "https://richkey.ae";

/** Exactly `n` words of neutral filler (deterministic). */
export function filler(n: number, seed = 0): string {
  const vocab = [
    "luxury",
    "property",
    "dubai",
    "homes",
    "investment",
    "villa",
    "apartment",
    "market",
    "buyers",
    "experts",
    "service",
    "projects",
    "advice",
    "waterfront",
    "community",
    "offplan",
    "handover",
    "location",
    "views",
    "living",
  ];
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(vocab[(i * 7 + seed) % vocab.length]!);
  return out.join(" ");
}

/** Builds HTML whose visible text has exactly `target` words, padding the `fill` slot with filler. */
function fillTo(target: number, build: (fill: string) => string, seed = 0): string {
  const have = countWords(visibleText(build("")));
  if (have > target) throw new Error(`fixed text already has ${have} words, target ${target}`);
  return build(filler(target - have, seed));
}

const NAV = ["Home", "About", "Projects", "Services", "News", "Team", "Contact"];
const navHtml = () => NAV.map((n) => `<a href="/${n === "Home" ? "" : n.toLowerCase()}">${n}</a>`).join(" ");
const SCHEMA = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"RichKey Properties","url":"${O}/"}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"RichKey Properties","url":"${O}/","logo":"${O}/logo.png"}</script>`;

/** The stub every URL served to crawlers: 191 visible words, same body on every page. */
function rawStub(path: string, description: string): string {
  return fillTo(
    191,
    (fill) => `<!doctype html><html lang="en"><head>
<title>RichKey Properties | Luxury Real Estate Dubai</title>
<meta name="description" content="${description}">
${SCHEMA}
<script src="/assets/index.js"></script></head>
<body><div id="root"></div><noscript>You need to enable JavaScript to run this app.</noscript>
<nav>${navHtml()}</nav>
<h1>RichKey Properties</h1><p>${fill}</p><span hidden>${path}</span></body></html>`,
    3,
  );
}

const PROJECTS = ["Equiterra 2", "Lyra", "Samana Collecta", "The Views"];

function images(count: number): string {
  // 61 of 80 images are more than 2.5x their rendered size; none are lazy loaded.
  return Array.from({ length: count }, (_, i) => {
    const oversized = i < 61;
    const alt = i % 4 === 0 ? "" : i % 4 === 1 ? ' alt="Project render"' : ' alt="RichKey project"';
    const altAttr = i % 4 === 0 ? "" : alt;
    return `<img src="/media/img-${i}.jpg"${altAttr} data-natural-width="${oversized ? 3000 : 800}" data-rendered-width="${oversized ? 400 : 600}" data-below-fold="${i > 6}">`;
  }).join("\n");
}

/** The page people see after JavaScript runs: 846 words, no H1. */
function renderedHome(): string {
  const facts = [
    "Dubai's boutique luxury real estate agency.",
    "Over 1000+ happy clients and 50+ developer partners. Our advisors speak 30+ languages.",
    "Trusted by 500+ clients and 20+ developers, with advisors in 20+ languages.",
    "Call us on ###PHONE### for a private viewing.",
    "Offer ends in 00 min 00 sec 00 ms",
    "Tack för din förfrågan! Vi återkommer till dig så snart som möjligt.",
    PROJECTS.map((p) => `${p} from AED 2,400,000 handover Q4 2027`).join(". "),
    "Rated 4.6 on Google from 157 reviews. Office 204no, Bay Square, Business Bay, Dubai.",
  ];
  return fillTo(
    846,
    (
      fill,
    ) => `<!doctype html><html lang="en"><head><title>RichKey Properties | Luxury Real Estate Dubai</title>
<meta name="description" content="RichKey Properties, a boutique agency showcasing Dubai's most distingui.">
${SCHEMA}
</head><body>
<header><nav>${navHtml()}</nav></header>
<main><h2>Featured projects</h2>${facts.map((f) => `<p>${f}</p>`).join("\n")}
<div class="cards">${PROJECTS.map((p) => `<div class="card"><h3>${p}</h3><button>Enquire Now</button></div>`).join("")}</div>
<h4>Why RichKey</h4><p>${fill}</p>
${images(80)}
<video src="/media/hero.mp4" autoplay muted preload="auto"></video>
<video src="/media/tour.mp4" autoplay muted preload="auto"></video>
<section><h2>Latest news</h2>${Array.from({ length: 9 }, (_, i) => `<a href="/blogs/article-${i + 1}">Article ${i + 1}</a>`).join(" ")}</section>
</main>
<footer><a href="#">Disclaimer</a> <a href="/privacy">Privacy</a></footer></body></html>`,
    5,
  );
}

const SITEMAP_PATHS = [
  "/",
  "/about",
  "/projects",
  "/services",
  "/news",
  "/team",
  "/contact",
  "/careers",
  "/faq",
  "/privacy",
  "/admin/leads",
];

export const RICHKEY_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${SITEMAP_PATHS.map((p) => `  <url><loc>${O}${p}</loc></url>`).join("\n")}
</urlset>`;

export const RICHKEY_LLMS_TXT = `# RichKey Properties
> Luxury real estate in Dubai.

## Pages
- [Home](${O}/)
- [Projects](${O}/projects)
- [Leads](${O}/admin/leads)
`;

export const RICHKEY_ROBOTS = `User-agent: *
Allow: /

Sitemap: ${O}/sitemap.xml
`;

/** Public project API response the page calls: 25 records, 21 unpublished drafts. */
export function richkeyProjectsJson() {
  return Array.from({ length: 25 }, (_, i) => ({
    id: `p${i + 1}`,
    name: i < PROJECTS.length ? PROJECTS[i] : `Project ${i + 1}`,
    is_published: i < 4,
    status: i < 4 ? "published" : "draft",
  }));
}

export function richkeyCrawl(): CrawlResult {
  const cut = "RichKey Properties showcasing Dubai's most distingui.";
  const home = makePage({
    url: `${O}/`,
    raw: rawStub("/", "RichKey Properties, a boutique agency showcasing Dubai's most distingui."),
    rendered: renderedHome(),
    bots: {
      googlebot: rawStub("/", cut),
      gptbot: rawStub("/", cut),
      claudebot: rawStub("/", cut),
      perplexitybot: rawStub("/", cut),
    },
    renderedExtras: {
      networkJson: [
        { url: "https://app.base44.com/api/apps/rk/entities/Project", body: richkeyProjectsJson() },
      ],
      overlays: [{ selector: "#callback-popup", coverage: 0.62, appearedAfterMs: 1500 }],
      axeViolations: [
        {
          id: "color-contrast",
          impact: "serious",
          nodes: 14,
          help: "Elements must meet minimum color contrast ratio thresholds",
        },
      ],
      lighthouse: { performance: 41, lcpMs: 4400, cls: 0.08 },
    },
  });
  const inner: CrawlPage[] = SITEMAP_PATHS.filter((p) => p !== "/" && p !== "/admin/leads").map((p) =>
    makePage({
      url: `${O}${p}`,
      status: p === "/team" ? 404 : 200,
      raw: rawStub(p, cut),
      rendered: rawStub(p, cut).replace("<h1>RichKey Properties</h1>", `<h1>${p.slice(1)}</h1>`),
      depth: 1,
    }),
  );
  const blogs: CrawlPage[] = Array.from({ length: 9 }, (_, i) =>
    makePage({
      url: `${O}/blogs/article-${i + 1}`,
      raw: rawStub(`/blogs/article-${i + 1}`, cut),
      rendered: `<html lang="en"><body><main><h1>Page Not Found</h1><p>The page you are looking for does not exist.</p></main></body></html>`,
      depth: 2,
      inbound: 1,
      pageType: "blog",
    }),
  );
  return makeCrawl(RICHKEY_URL, [home, ...inner, ...blogs], {
    robotsTxt: { url: `${O}/robots.txt`, status: 200, body: RICHKEY_ROBOTS },
    sitemap: {
      sources: [`${O}/sitemap.xml`],
      status: 200,
      urls: SITEMAP_PATHS.map((p) => ({ loc: `${O}${p}` })),
    },
    llmsTxt: { url: `${O}/llms.txt`, status: 200, body: RICHKEY_LLMS_TXT },
    notFoundProbes: [
      {
        url: `${O}/this-page-does-not-exist-xyz`,
        status: 200,
        wordCount: 191,
        title: "RichKey Properties | Luxury Real Estate Dubai",
      },
      {
        url: `${O}/autopilot-probe-8f3k2`,
        status: 200,
        wordCount: 191,
        title: "RichKey Properties | Luxury Real Estate Dubai",
      },
    ],
    brokenLinks: [{ from: `${O}/`, to: `${O}/team`, status: 404, internal: true }],
  });
}

/** The numbers the P1 acceptance test checks against (spec section 25, P1). */
export const RICHKEY_BASELINE = {
  rawHomeWords: 191,
  renderedHomeWords: 846,
  renderedHomeH1Count: 0,
  botReadabilityPercent: 22.6,
  softNotFound: true,
  adminInSitemap: "/admin/leads",
  placeholder: "###PHONE###",
} as const;
