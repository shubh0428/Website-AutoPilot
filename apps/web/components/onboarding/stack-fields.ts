// site_stack fields the owner confirms in step 3 (spec section 9, stack detection).
export const STACK_FIELDS = [
  { key: "host", label: "Host", hint: "vercel, netlify, cloudflare" },
  { key: "framework", label: "Framework", hint: "next.js, astro" },
  { key: "cms", label: "CMS or store", hint: "wordpress, shopify" },
  { key: "database", label: "Database", hint: "supabase, firebase" },
  { key: "builder", label: "Site builder", hint: "webflow, wix, base44" },
  { key: "cdn", label: "CDN", hint: "cloudflare" },
] as const;

export type StackKey = (typeof STACK_FIELDS)[number]["key"];
