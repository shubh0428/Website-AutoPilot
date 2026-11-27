// Copy for the marketing page. Example numbers come from the RichKey baseline audit of 27 Nov 2026
// (packages/rules/src/fixtures/richkey.ts), shown anonymised as "a property agency".
import type { AgentName } from "@autopilot/core";
import { FREE_SCAN } from "@autopilot/core/scan";

export const BASELINE = {
  measuredOn: "27 Nov 2026",
  rawWords: 191,
  renderedWords: 846,
  renderedH1: 0,
  botReadability: 22.6,
} as const;

export interface LoopStage {
  label: string;
  agents: AgentName[];
  what: string;
  /** What happens to the sample fix at this stage. */
  log: string;
}

// The 6 stages of the autopilot loop, same labels as components/pipeline-strip.tsx.
export const LOOP: LoopStage[] = [
  {
    label: "Connect",
    agents: ["Conductor", "Strategist"],
    what: "You connect GitHub or your CMS. Conductor plans the run and Strategist ranks the work.",
    log: "Queued: check the home page of a property agency",
  },
  {
    label: "Look",
    agents: ["Scout", "Lens", "Oracle", "Rival", "Radar"],
    what: "Scout finds every page. Lens reads each one as GPTBot sees it and as a person sees it.",
    log: "Lens: the home page has no main heading, for bots or for people",
  },
  {
    label: "Diagnose",
    agents: ["Doctor", "Ledger"],
    what: "Doctor checks what Lens saw against the problem library and writes the issue with evidence.",
    log: "Doctor: rule R012 failed, 0 H1 headings found. Green tier",
  },
  {
    label: "Fix",
    agents: ["Lantern", "Renderer", "Scribe", "Marker"],
    what: "The right Fix agent writes the change as a pull request, using words already on your page.",
    log: "Lantern: opened a pull request, 1 file changed",
  },
  {
    label: "Publish",
    agents: ["Judge", "Courier"],
    what: "Judge tests the change on a private preview. Courier ships it once it passes and you agree.",
    log: "Judge: all checks passed on the preview. Courier deployed it",
  },
  {
    label: "Watch",
    agents: ["Sentinel"],
    what: "Sentinel checks the live site every day and rolls back anything that breaks.",
    log: "Sentinel: live and watched. Rollback is one click",
  },
];

export const BEFORE_AFTER: { label: string; before: string; after: string }[] = [
  {
    label: "Words bots can read on the home page",
    before: `${BASELINE.rawWords} of ${BASELINE.renderedWords}`,
    after: `${BASELINE.renderedWords} of ${BASELINE.renderedWords}`,
  },
  { label: "Main headings (H1) on the home page", before: "0", after: "1" },
  { label: "Missing pages that answer as real pages", before: "Yes", after: "No" },
  { label: "Admin address listed in the sitemap", before: "Listed", after: "Removed" },
  { label: "Template text such as ###PHONE### on the page", before: "Found", after: "Replaced" },
];

export const STACK: { name: string; what: string }[] = [
  { name: "GitHub", what: "Every code change arrives as a pull request you can read." },
  { name: "Vercel", what: "Judge tests on a preview deploy before anything goes live." },
  { name: "WordPress", what: "Pages, posts and metadata as drafts you approve." },
  { name: "Shopify", what: "Product pages, collections and their search details." },
  { name: "Webflow", what: "CMS items and page settings, published when you say so." },
  { name: "Supabase", what: "Draft rows in your own database, through a scoped role." },
  { name: "Search Console", what: "Indexing, clicks and rankings, read through the official API." },
];

export const TOUR: { src: string; title: string; text: string; alt: string }[] = [
  {
    src: "/marketing/agent-floor.webp",
    title: "Agent Floor",
    text: "All 22 agents on one screen, grouped by layer. See who is working, who waits for you and what each one changed today.",
    alt: "The Agent Floor: the 6 stage loop at the top, agent cards grouped by layer and a live activity feed on the right",
  },
  {
    src: "/marketing/approvals.webp",
    title: "Approvals",
    text: "Each change waits here with what it fixes, the test results from the preview and the pull request. Approve or reject in one click.",
    alt: "The Approvals screen: changes waiting for a yes or no, each with its tier, the agent that wrote it and the checks it passed",
  },
  {
    src: "/marketing/ai-answers.webp",
    title: "AI answers",
    text: "The questions your buyers ask ChatGPT, Claude and Perplexity, what each one answered and which sites it named instead of yours.",
    alt: "The AI answers screen: share of voice, citation share and a table of answers from ChatGPT, Claude and Perplexity",
  },
];

export const FAQ: { q: string; a: string }[] = [
  {
    q: "Do I need to move my site to a new platform?",
    a: "No. The agents work with what you have: a GitHub repository, WordPress, Shopify, Webflow or your own database. Changes go out the way your site already ships.",
  },
  {
    q: "Will anything change on my site without me knowing?",
    a: "No. Every change is tested on a private preview first and waits for your approval. You can let small, low risk fixes go out on their own, and Sentinel rolls back anything that breaks.",
  },
  {
    q: "What does the free scan look at?",
    a: `Up to ${FREE_SCAN.maxPages} public pages, the same pages any visitor can open. It compares what bots receive with what people see and lists what stops you from being found. It never logs in or fills in forms.`,
  },
  {
    q: "Which AI assistants do you check?",
    a: "ChatGPT, Claude, Gemini and Perplexity, through their official APIs. Oracle asks them the questions your buyers ask and notes who they name and which pages they quote.",
  },
  {
    q: "What happens to private pages you find?",
    a: "We never open them. If your sitemap or files point to an admin login or a private page, we report that it is exposed and offer a fix that hides it.",
  },
  {
    q: "How much does it cost?",
    a: "Plans are priced per site per month. Prices are to be confirmed; the free scan costs nothing and needs no account.",
  },
];
