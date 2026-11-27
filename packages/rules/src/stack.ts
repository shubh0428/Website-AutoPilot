// Stack detection (spec section 9, step 3): host, framework, CMS, database, builder, CDN with confidence.
import type { SiteStack } from "@autopilot/core";

export interface StackSignals {
  headers: Record<string, string>; // lower case keys
  html: string;
  networkHosts?: string[]; // hosts the rendered page called
  cname?: string | null;
}

interface Hit {
  field: keyof Omit<SiteStack, "confidence" | "confirmed">;
  value: string;
  confidence: number;
  evidence: string;
}

export function detectStack(s: StackSignals): SiteStack & { evidence: Record<string, string> } {
  const h = Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const html = s.html;
  const hosts = (s.networkHosts ?? []).join(" ");
  const generator = html.match(/<meta[^>]+name=["']generator["'][^>]+content=["']([^"']+)["']/i)?.[1] ?? "";
  const hits: Hit[] = [];
  const add = (field: Hit["field"], value: string, confidence: number, evidence: string) =>
    hits.push({ field, value, confidence, evidence });

  if (h["x-vercel-id"] || h["server"]?.toLowerCase() === "vercel")
    add("host", "vercel", 0.95, "x-vercel-id header");
  if (s.cname?.includes("vercel-dns.com")) add("host", "vercel", 0.9, "CNAME to vercel-dns.com");
  if (h["x-nf-request-id"] || h["server"]?.toLowerCase() === "netlify")
    add("host", "netlify", 0.95, "x-nf-request-id header");
  if (h["cf-ray"]) add("cdn", "cloudflare", 0.9, "cf-ray header");
  if (h["x-shopify-stage"] || /cdn\.shopify\.com/.test(html))
    add("cms", "shopify", 0.95, "Shopify assets or header");
  if (/cdn\.shopify\.com/.test(html)) add("host", "shopify", 0.9, "cdn.shopify.com assets");
  if (/\/_next\//.test(html) || h["x-powered-by"]?.includes("Next.js"))
    add("framework", "nextjs", 0.9, "/_next/ assets");
  if (/\/_astro\//.test(html) || /astro/i.test(generator))
    add("framework", "astro", 0.85, "Astro assets or generator");
  if (/\/wp-content\/|\/wp-includes\//.test(html) || /wordpress/i.test(generator))
    add("cms", "wordpress", 0.95, "/wp-content/ assets");
  if (/assets\.website-files\.com|website-files\.com/.test(html) || /webflow/i.test(generator))
    add("builder", "webflow", 0.95, "Webflow assets");
  if (/media\.base44\.com|base44/i.test(html)) add("builder", "base44", 0.9, "Base44 assets");
  if (/static\.wixstatic\.com|wix\.com/i.test(html)) add("builder", "wix", 0.9, "Wix assets");
  if (/framerusercontent\.com/.test(html)) add("builder", "framer", 0.9, "Framer assets");
  if (/squarespace/i.test(html)) add("builder", "squarespace", 0.8, "Squarespace assets");
  if (/\.supabase\.co/.test(hosts) || /\.supabase\.co/.test(html))
    add("database", "supabase", 0.8, "calls to *.supabase.co");
  if (/firebaseio\.com|firestore\.googleapis\.com/.test(hosts + html))
    add("database", "firebase", 0.8, "Firebase calls");
  if (/cdn\.sanity\.io/.test(html)) add("cms", "sanity", 0.8, "cdn.sanity.io assets");
  if (/ctfassets\.net/.test(html)) add("cms", "contentful", 0.8, "ctfassets.net assets");
  if (/__NUXT__|\/_nuxt\//.test(html)) add("framework", "nuxt", 0.85, "/_nuxt/ assets");
  if (
    /data-reactroot|__REACT_DEVTOOLS|id="root"><\/div>/.test(html) &&
    !hits.some((x) => x.field === "framework")
  )
    add("framework", "react", 0.5, "React root element");

  const pick = (field: Hit["field"]) =>
    hits.filter((x) => x.field === field).sort((a, b) => b.confidence - a.confidence)[0];
  const fields: Hit["field"][] = ["host", "framework", "cms", "database", "builder", "cdn"];
  const out: SiteStack & { evidence: Record<string, string> } = {
    host: null,
    framework: null,
    cms: null,
    database: null,
    builder: null,
    cdn: null,
    confidence: {},
    confirmed: false,
    evidence: {},
  };
  for (const f of fields) {
    const best = pick(f);
    if (!best) continue;
    out[f] = best.value;
    out.confidence[f] = best.confidence;
    out.evidence[f] = best.evidence;
  }
  return out;
}

/** The connection mode a stack suggests (spec sections 7 and 8). */
export function suggestedMode(
  stack: Pick<SiteStack, "host" | "framework" | "cms" | "builder">,
): "github" | "cms" | "edge" | "fix_pack" {
  if (stack.builder) return "edge";
  if (stack.cms) return "cms";
  if (stack.host === "vercel" || stack.host === "netlify" || stack.framework) return "github";
  return "fix_pack";
}
