// The 14 onboarding keys from spec section 9, in the spec's order.

export type ConnectionStatus = "not_connected" | "connecting" | "connected" | "needs_attention";

export const STATUS_LABEL: Record<ConnectionStatus, string> = {
  not_connected: "Not connected",
  connecting: "Connecting",
  connected: "Connected",
  needs_attention: "Needs attention",
};

export type ChecklistKey =
  | "url"
  | "hosting"
  | "github"
  | "cms"
  | "database"
  | "host_account"
  | "gsc"
  | "ga4"
  | "bing"
  | "gbp"
  | "dns"
  | "brand_kit"
  | "approver"
  | "competitors"
  | "ai_assistants"
  | "serp";

export type ChecklistGroup = "start" | "change" | "measure";

export interface ChecklistItem {
  key: ChecklistKey;
  n: number;
  title: string;
  group: ChecklistGroup;
  need: string;
  why: string;
  unlocks: string;
  /** How the owner hands it over, as plain numbered steps. */
  steps: string[];
  /** Rows of the connections table that count for this key. */
  types: string[];
  /** True when the connect flow is not in this release yet. */
  comingNext: boolean;
}

export const GROUP_LABEL: Record<ChecklistGroup, { title: string; plain: string }> = {
  start: {
    title: "To get started",
    plain: "The basics every site needs. Most are already filled in from the scan.",
  },
  change: {
    title: "So agents can change the site",
    plain: "Without these, fixes arrive as a ready made pack for your developer instead of going live.",
  },
  measure: {
    title: "So agents can measure results",
    plain: "Rankings, traffic and local visibility. Reports stay thin until these are in.",
  },
};

export const CHECKLIST: readonly ChecklistItem[] = [
  {
    key: "url",
    n: 1,
    title: "Live URL",
    group: "start",
    need: "Required",
    why: "Starting point for every scan.",
    unlocks: "Free scan, bot view by Lens, AI answer panel by Oracle",
    steps: ["Nothing to do. The address you scanned is saved."],
    types: [],
    comingNext: false,
  },
  {
    key: "hosting",
    n: 2,
    title: "Hosting",
    group: "start",
    need: "Required",
    why: "Tells agents how changes go live and how to roll them back.",
    unlocks: "Choosing the safe publish path, rollback plans by Sentinel",
    steps: [
      "Scout detects the host from your site's headers and DNS during the scan.",
      "Check the detected stack at the top of this page.",
      "Confirming it in one click arrives in the next release.",
    ],
    types: [],
    comingNext: true,
  },
  {
    key: "github",
    n: 3,
    title: "Code (GitHub)",
    group: "change",
    need: "For code sites",
    why: "So agents can open pull requests instead of touching the live site.",
    unlocks: "Pull requests by Courier, code fixes by Renderer, Marker and Sprinter",
    steps: [
      "Install the Autopilot Core GitHub App.",
      "Pick only the repository for this site. The app cannot see anything else.",
      "Every change then arrives as a pull request with a preview link. Agents never merge their own work.",
    ],
    types: ["github"],
    comingNext: true,
  },
  {
    key: "cms",
    n: 4,
    title: "CMS",
    group: "change",
    need: "For CMS sites",
    why: "To change pages, titles, schema, blogs and products as drafts.",
    unlocks: "Title and schema fixes by Marker, new pages by Architect, posts by Scribe",
    steps: [
      "WordPress: create an application password for a user with the Editor role.",
      "Shopify, Webflow, Sanity, Contentful or Strapi: approve our app or create a token limited to content.",
      "Changes go in as drafts and are published only after the Judge passes them.",
    ],
    types: ["wordpress", "shopify", "webflow", "sanity", "contentful", "strapi"],
    comingNext: true,
  },
  {
    key: "database",
    n: 5,
    title: "Database",
    group: "change",
    need: "If content lives in a database",
    why: "To publish blogs, images and content records.",
    unlocks: "Publishing posts and content records by Courier",
    steps: [
      "Create a database user that can only read and write your content tables.",
      "Agents are blocked from user, lead and payment tables, even if the key would allow it.",
    ],
    types: ["database"],
    comingNext: true,
  },
  {
    key: "host_account",
    n: 6,
    title: "Hosting account (Vercel)",
    group: "change",
    need: "Recommended",
    why: "Preview deploys, production status, instant rollback and logs.",
    unlocks: "Preview checks by Judge, instant rollback by Sentinel, deploy status for Courier",
    steps: [
      "Add the Autopilot Core integration to the one Vercel or Netlify project for this site.",
      "Or create a token scoped to that project. Agents never change your environment variables.",
    ],
    types: ["vercel", "netlify", "cloudflare"],
    comingNext: true,
  },
  {
    key: "gsc",
    n: 7,
    title: "Search Console",
    group: "measure",
    need: "Strongly recommended",
    why: "Indexing status, the searches you appear for, sitemaps and page inspection.",
    unlocks: "Rankings and indexing by Radar, the Search Rankings score",
    steps: [
      "Open Google Search Console and choose this site's property.",
      "Go to Settings, then Users and permissions, then Add user.",
      "Add our service account email with Full permission. You can remove it in one click at any time.",
    ],
    types: ["gsc"],
    comingNext: true,
  },
  {
    key: "ga4",
    n: 8,
    title: "Google Analytics 4",
    group: "measure",
    need: "Recommended",
    why: "Traffic, conversions and visits that come from AI assistants.",
    unlocks: "Traffic and AI referral numbers in weekly reports",
    steps: [
      "Open Google Analytics, then Admin, then Property access management.",
      "Add our service account email as a Viewer.",
    ],
    types: ["ga4"],
    comingNext: true,
  },
  {
    key: "bing",
    n: 9,
    title: "Bing",
    group: "measure",
    need: "Recommended",
    why: "How you are doing on Bing and in Copilot answers.",
    unlocks: "Bing rankings by Radar",
    steps: [
      "Open Bing Webmaster Tools and import your site from Search Console, or add it by hand.",
      "Add our email as a user under Settings, then User management.",
    ],
    types: ["bing"],
    comingNext: true,
  },
  {
    key: "gbp",
    n: 10,
    title: "Business Profile",
    group: "measure",
    need: "For local businesses",
    why: "Local ranking, reviews and posts on Google Maps.",
    unlocks: "Review replies and profile posts by Herald",
    steps: [
      "Open your Google Business Profile, then Business profile settings, then Managers.",
      "Add our email as a Manager.",
    ],
    types: ["gbp"],
    comingNext: true,
  },
  {
    key: "dns",
    n: 11,
    title: "DNS",
    group: "change",
    need: "Only if needed",
    why: "Verification records, edge mode and redirects.",
    unlocks: "Edge mode by Renderer for locked builders, redirects by Gatekeeper",
    steps: [
      "Most sites never need this. We will ask only if a fix depends on it.",
      "If asked, either create a DNS token limited to this domain, or add the records we give you yourself.",
    ],
    types: ["dns", "edge"],
    comingNext: true,
  },
  {
    key: "brand_kit",
    n: 12,
    title: "Brand kit",
    group: "start",
    need: "Yes, one time",
    why: "Correct facts, voice, colours and claims to avoid.",
    unlocks: "On brand copy by Scribe, the brand guard in Judge, fact checks by Ledger",
    steps: [
      "Confirm your facts on the Facts page today. Agents only use confirmed facts.",
      "Uploading a logo, colours and banned claims arrives in the next release.",
    ],
    types: [],
    comingNext: true,
  },
  {
    key: "approver",
    n: 13,
    title: "Approver contact",
    group: "start",
    need: "Required",
    why: "Who says yes to Amber and Red changes, and who gets the weekly report.",
    unlocks: "Approval links by email and WhatsApp, weekly reports",
    steps: [
      "Until this is set, approvals wait in the Approvals tab of this dashboard.",
      "Adding an email address and WhatsApp number for the approver arrives in the next release.",
    ],
    types: ["email", "whatsapp"],
    comingNext: true,
  },
  {
    key: "ai_assistants",
    n: 14,
    title: "AI assistant keys",
    group: "measure",
    need: "One at least",
    why: "What ChatGPT, Claude, Gemini and Perplexity say when a buyer asks about you.",
    unlocks: "AI answer tracking by Oracle, and the share of voice and citation scores",
    steps: [
      "Paste a key for any assistant you want us to ask. One is enough to start.",
      "Each is your own account, so you see the bill and can revoke it whenever you like.",
      "Without any key, Oracle cannot ask anything and the two AI scores stay empty.",
    ],
    types: ["ai_openai", "ai_anthropic", "ai_gemini", "ai_perplexity"],
    comingNext: false,
  },
  {
    key: "serp",
    n: 15,
    title: "Search results data",
    group: "measure",
    need: "Optional",
    why: "Where you sit in Google results, and what Google's own AI answer says.",
    unlocks: "Google AI Overviews in Oracle, mentions found by Herald, daily rank tracking",
    steps: [
      "Create a DataForSEO account and paste the login and password it gives you.",
      "Without it, rankings come from Search Console's own average position instead, which is free but is not a live search result.",
    ],
    types: ["serp"],
    comingNext: false,
  },
  {
    key: "competitors",
    n: 16,
    title: "Competitors",
    group: "start",
    need: "Optional",
    why: "Better AI answer panels and gap analysis.",
    unlocks: "Competitor tracking in AI answers by Oracle, content gaps by Rival",
    steps: [
      "Oracle and Rival suggest competitors from AI answers and search results.",
      "Picking and editing them here arrives in the next release.",
    ],
    types: [],
    comingNext: true,
  },
];
