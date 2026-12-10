// Metadata for the 22 agents (spec section 6). Names are placeholders: rename here only.
import type { AgentLayer, AgentName } from "./types";

export interface AgentMeta {
  name: AgentName;
  layer: AgentLayer;
  subtitle: string;
  job: string;
  owns: string[];
  tools: string;
}

export interface LayerMeta {
  id: AgentLayer;
  label: string;
  purpose: string;
  color: string; // used only as a 2 px top border and the layer chip
}

export const LAYERS: readonly LayerMeta[] = [
  {
    id: "command",
    label: "Command",
    purpose: "Plans each run and decides what to fix first",
    color: "#94A3B8",
  },
  { id: "sense", label: "Sense", purpose: "Reads the site, rankings and AI answers", color: "#22D3EE" },
  {
    id: "diagnose",
    label: "Diagnose",
    purpose: "Finds problems and keeps the facts straight",
    color: "#A78BFA",
  },
  { id: "fix", label: "Fix", purpose: "Writes the code, pages, schema and copy", color: "#C8F031" },
  { id: "grow", label: "Grow", purpose: "Builds reputation off the site", color: "#F472B6" },
  {
    id: "ship",
    label: "Ship and guard",
    purpose: "Checks, publishes and watches every change",
    color: "#2DD4BF",
  },
  {
    id: "design",
    label: "Design",
    purpose: "Redesigns pages on brand, and proves the change did no harm",
    color: "#FB923C",
  },
] as const;

export const ALL_RULES = Array.from({ length: 32 }, (_, i) => `R${String(i + 1).padStart(3, "0")}`);

export const AGENTS: readonly AgentMeta[] = [
  {
    name: "Conductor",
    layer: "command",
    subtitle: "Runs the team",
    job: "The project manager: plans each run, hands out tasks, retries failures",
    owns: ALL_RULES,
    tools: "LangGraph state machine, pgmq job queue",
  },
  {
    name: "Strategist",
    layer: "command",
    subtitle: "Sets priorities",
    job: "Decides what to fix first and learns what works",
    owns: ALL_RULES,
    tools: "Impact x effort scoring, Thompson sampling over fix types, uplift tracking",
  },
  {
    name: "Scout",
    layer: "sense",
    subtitle: "Finds pages",
    job: "Finds every page on the site",
    owns: ["R003", "R006", "R008"],
    tools: "Playwright crawler, sitemap and link graph, polite rate limit",
  },
  {
    name: "Lens",
    layer: "sense",
    subtitle: "Bot's eye view",
    job: "Reads each page as Googlebot, GPTBot, ClaudeBot and PerplexityBot see it, and as a human sees it",
    owns: ["R001", "R004"],
    tools: "Raw fetch per bot user agent vs headless render, text diff, word count ratio",
  },
  {
    name: "Oracle",
    layer: "sense",
    subtitle: "Asks the AIs",
    job: "Asks AI assistants the buyer questions every week",
    owns: ["R022", "R023", "R024"],
    tools: "Prompt panels, answer parsing, mention and citation extraction, share of voice",
  },
  {
    name: "Rival",
    layer: "sense",
    subtitle: "Studies rivals",
    job: "Studies the competitors Google and AI pick instead",
    owns: ["R007", "R021", "R024"],
    tools: "SERP API, page type and schema diff, content gap clustering",
  },
  {
    name: "Radar",
    layer: "sense",
    subtitle: "Tracks ranks",
    job: "Tracks rankings, clicks and indexing",
    owns: ["R002", "R006", "R011"],
    tools: "Search Console API, Bing Webmaster API, rank tracking API",
  },
  {
    name: "Doctor",
    layer: "diagnose",
    subtitle: "Lists issues",
    job: "Runs the problem library and writes the issue list with evidence",
    owns: ALL_RULES,
    tools: "Rule engine, severity scoring, screenshot and snippet capture",
  },
  {
    name: "Ledger",
    layer: "diagnose",
    subtitle: "Keeps facts",
    job: "Keeps one true set of business facts and flags contradictions",
    owns: ["R019", "R020"],
    tools: "Fact extraction, entity resolution, cross source comparison",
  },
  {
    name: "Gatekeeper",
    layer: "fix",
    subtitle: "Crawl rules",
    job: "Fixes crawl rules, status codes, redirects and exposed paths",
    owns: ["R002", "R003", "R004", "R005", "R006", "R009", "R031", "R032"],
    tools: "robots.txt generator, redirect map, 404 handler, exposure scanner",
  },
  {
    name: "Renderer",
    layer: "fix",
    subtitle: "Full HTML",
    job: "Makes sure bots get the full page, not a blank app shell",
    owns: ["R001"],
    tools: "Prerender service, edge worker, or SSR migration",
  },
  {
    name: "Marker",
    layer: "fix",
    subtitle: "Schema",
    job: "Writes and validates structured data on every page",
    owns: ["R015", "R016"],
    tools: "JSON-LD templates per page type, schema validator",
  },
  {
    name: "Cartographer",
    layer: "fix",
    subtitle: "Maps, links",
    job: "Draws the site map for bots: sitemaps, llms.txt, internal links",
    owns: ["R003", "R006", "R008", "R018"],
    tools: "Link graph scoring, sitemap and llms.txt builders, breadcrumbs",
  },
  {
    name: "Architect",
    layer: "fix",
    subtitle: "New pages",
    job: "Builds missing pages from templates: project, product, location, developer, legal",
    owns: ["R007", "R017", "R024", "R028"],
    tools: "Page templates, data binding to the fact registry",
  },
  {
    name: "Scribe",
    layer: "fix",
    subtitle: "Copy, FAQs",
    job: "Writes titles, descriptions, fact blocks, FAQs and guides in the brand voice",
    owns: ["R011", "R013", "R017", "R022"],
    tools: "LLM writing with brand style guide, readability and duplication checks",
  },
  {
    name: "Polyglot",
    layer: "fix",
    subtitle: "Languages",
    job: "Creates language versions and hreflang tags",
    owns: ["R010"],
    tools: "LLM translation with glossary, hreflang builder",
  },
  {
    name: "Sprinter",
    layer: "fix",
    subtitle: "Speed",
    job: "Makes pages fast",
    owns: ["R029", "R030"],
    tools: "Image resize and WebP or AVIF, lazy loading, video posters, Lighthouse",
  },
  {
    name: "Imagesmith",
    layer: "grow",
    subtitle: "Pictures",
    job: "Draws the lead picture for a piece of writing",
    owns: [],
    tools: "Image model, brand kit colours and voice, WebP conversion through Sprinter",
  },
  {
    name: "Lantern",
    layer: "fix",
    subtitle: "Readability",
    job: "Fixes readability, headings, alt text, popups and leftover template text",
    owns: ["R012", "R014", "R025", "R026", "R027"],
    tools: "axe-core, WCAG contrast math, placeholder scanner, vision alt text",
  },
  {
    name: "Herald",
    layer: "grow",
    subtitle: "Reviews, PR",
    job: "Builds the brand's reputation off the site: profiles, reviews, mentions",
    owns: ["R020", "R021", "R023"],
    tools: "Business Profile API, portal checks, review request flows, PR drafts",
  },
  {
    name: "Judge",
    layer: "ship",
    subtitle: "Checks",
    job: "Checks every change before it goes live",
    owns: ALL_RULES,
    tools: "Tests, visual diff, schema validation, fact check, brand guard, approval queue",
  },
  {
    name: "Courier",
    layer: "ship",
    subtitle: "Publishes",
    job: "Publishes approved fixes to the live site",
    owns: ALL_RULES,
    tools: "GitHub pull requests, CMS APIs, edge worker deploy",
  },
  {
    name: "Sentinel",
    layer: "ship",
    subtitle: "Watches",
    job: "Watches the live site and rolls back anything that breaks",
    owns: ALL_RULES,
    tools: "Daily crawl diff, uptime and Core Web Vitals monitoring, one click rollback",
  },
  {
    name: "Muse",
    layer: "design",
    subtitle: "Reads the brand",
    job: "Works out the brand from the site you already have, and drafts it for you to check",
    owns: [],
    tools: "Page reader, colour and type extraction, logo detection",
  },
  {
    name: "Wayfinder",
    layer: "design",
    subtitle: "Audits the experience",
    job: "Checks the key pages on phone, tablet and desktop and ranks what gets in the way",
    owns: [],
    tools: "Playwright on three screen sizes, Hallmark audit rules, Vercel interface guidelines",
  },
  {
    name: "Composer",
    layer: "design",
    subtitle: "Designs the page",
    job: "Builds three real options for a page from the blueprint for your industry",
    owns: [],
    tools: "Design Brain retrieval, sandbox rendering, screenshots",
  },
  {
    name: "Animator",
    layer: "design",
    subtitle: "Adds the movement",
    job: "Adds the movement a design needs, and a still version for anyone who wants less",
    owns: [],
    tools: "GSAP, Lenis, reduced motion fallbacks",
  },
  {
    name: "Critic",
    layer: "design",
    subtitle: "Judges the design",
    job: "Scores every option and rejects anything we would be embarrassed to show you",
    owns: [],
    tools: "Taste rules, machine made giveaway detection, brand kit checks",
  },
  {
    name: "Guard",
    layer: "design",
    subtitle: "Protects the basics",
    job: "Stops any design that would slow the site, hide text or lock people out",
    owns: [],
    tools: "Core Web Vitals, axe accessibility, bot readability, reduced motion",
  },
  {
    name: "Builder",
    layer: "design",
    subtitle: "Turns it into code",
    job: "Turns the design you chose into a pull request with a preview to look at",
    owns: [],
    tools: "Code generation, GitHub pull requests through Courier, Vercel previews",
  },
] as const;

export const AGENT_NAMES: AgentName[] = AGENTS.map((a) => a.name);
export const AGENT_BY_NAME: Record<AgentName, AgentMeta> = Object.fromEntries(
  AGENTS.map((a) => [a.name, a]),
) as Record<AgentName, AgentMeta>;
export const LAYER_BY_ID = Object.fromEntries(LAYERS.map((l) => [l.id, l])) as Record<AgentLayer, LayerMeta>;

export function isAgentName(v: unknown): v is AgentName {
  return typeof v === "string" && (AGENT_NAMES as string[]).includes(v);
}

/** Product naming constants (spec section 30: names are placeholders). */
export const PRODUCT_NAME = "Autopilot Core";
