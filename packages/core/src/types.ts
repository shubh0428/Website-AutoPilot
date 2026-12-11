// Core contracts from spec section 21. Everything else in the repo depends on these.
// Keep the section 21 shapes stable; supporting types below fill in what section 21 references.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BotKey } from "./bots";

export type Tier = "green" | "amber" | "red";
export type Mode = "github" | "cms" | "database" | "edge" | "fix_pack";
export type Severity = "critical" | "high" | "medium" | "low";

export interface Evidence {
  urls: string[];
  screenshots?: string[]; // storage paths
  snippets?: { label: string; text: string }[];
  numbers?: Record<string, number>;
  /**
   * Colour pairs an accessibility check measured, kept so a fix can darken the real value.
   *
   * Without these a contrast fix has to invent a replacement, and inventing a colour means
   * inventing somebody's brand, so the fix declines instead.
   */
  contrast?: {
    selector: string;
    foreground?: string;
    background?: string;
    ratio?: number;
    fontSizePx?: number;
    bold?: boolean;
  }[];
  verified: boolean; // VERIFIED vs ESTIMATED
}

export interface RuleContext {
  site: Site;
  stack: SiteStack;
  crawl: CrawlResult;
  facts: Fact[];
  gsc?: GscSummary;
  oracle?: OracleSummary;
}

export interface RuleFinding {
  pageUrl?: string;
  severity: Severity;
  titlePlain: string;
  evidence: Evidence;
}

export interface RuleResult {
  ruleId: string;
  passed: boolean;
  tested: boolean;
  findings: RuleFinding[];
}

export interface Rule {
  id: string; // 'R001'
  family: string;
  name: string;
  costPlain: string;
  defaultTier: Tier;
  owners: AgentName[];
  test(ctx: RuleContext): Promise<RuleResult>;
}

export interface ChangeRequest {
  siteId: string;
  issueId: string;
  agent: AgentName;
  tier: Tier;
  titlePlain: string;
  whyPlain: string;
  evidence: Evidence;
  kind: "code" | "content" | "db_rows" | "edge_config" | "profile";
  payload: unknown; // connector specific
}

export interface PreviewResult {
  previewUrl?: string;
  draftRef: string;
}
export interface PublishResult {
  liveRef: string;
  url?: string;
  deployId?: string;
}

// The one internal language every connector speaks
export interface SiteConnector {
  kind: string;
  capabilities: {
    readPage: boolean;
    changeCode: boolean;
    changeContent: boolean;
    changeDb: boolean;
    preview: boolean;
    rollback: boolean;
  };
  healthCheck(): Promise<{ ok: boolean; problems: string[] }>;
  readPage(url: string): Promise<{ html: string; source: "api" | "http" }>;
  applyChange(req: ChangeRequest): Promise<PreviewResult>; // creates PR, draft, draft row or edge draft
  publish(draftRef: string): Promise<PublishResult>; // merge, publish, flip flag, deploy worker
  rollback(liveRef: string): Promise<void>;
}

export interface SearchConnector {
  kind: "gsc" | "bing" | "ga4" | "gbp";
  pullDaily(siteId: string, date: string): Promise<void>;
  afterDeploy?(siteId: string, changedUrls: string[]): Promise<void>; // sitemap, IndexNow, inspection
}

export type AgentName =
  | "Conductor"
  | "Strategist"
  | "Scout"
  | "Lens"
  | "Oracle"
  | "Rival"
  | "Radar"
  | "Doctor"
  | "Ledger"
  | "Gatekeeper"
  | "Renderer"
  | "Marker"
  | "Cartographer"
  | "Architect"
  | "Scribe"
  | "Polyglot"
  | "Sprinter"
  | "Imagesmith"
  | "Lantern"
  | "Herald"
  | "Judge"
  | "Courier"
  | "Sentinel"
  // The Design Studio team (docs/design-studio/DESIGN_STUDIO.md).
  | "Muse"
  | "Wayfinder"
  | "Composer"
  | "Animator"
  | "Critic"
  | "Guard"
  | "Builder";

export type AgentEventKind =
  | "status"
  | "thought_summary"
  | "tool_call"
  | "finding"
  | "change_proposed"
  | "waiting_approval"
  | "published"
  | "rolled_back"
  | "error"
  | "metric";

export interface AgentEvent {
  runId: string;
  siteId: string;
  agent: AgentName;
  kind: AgentEventKind;
  messagePlain: string; // shown on the agent card, max 120 chars
  payload?: Record<string, unknown>;
}

/** The payload of a tool_call event: one real call to an outside service or to the client's site. */
export interface ToolCallPayload {
  /** Which outside service this step touched. */
  connector:
    | "github"
    | "vercel"
    | "gsc"
    | "ga4"
    | "gbp"
    | "indexnow"
    | "bing"
    | "anthropic"
    | "openai"
    | "gemini"
    | "perplexity"
    | "serp"
    | "database"
    | "cms"
    | "edge"
    | "email"
    | "whatsapp"
    | "stripe"
    | "site"; // the client's own website (crawl, render, measure)
  action: string; // short verb phrase, plain English: "open pull request", "read page"
  target?: string; // what it acted on: "hs-Shubh/site#12", "https://example.com/about"
  ok: boolean; // false when the call failed
  ms?: number; // how long it took
  detail?: string; // one short line of extra context or the error, no secrets, at most 200 characters
  /** At most 40 lines of the file being written, for "the code running live". */
  code?: { path: string; language?: string; snippet: string };
}

export type AgentLayer = "command" | "sense" | "diagnose" | "fix" | "grow" | "ship" | "design";

export interface Agent<I, O> {
  name: AgentName;
  layer: AgentLayer;
  subtitle: string; // card subtitle, e.g. "Bot's eye view"
  owns: string[]; // rule ids
  run(input: I, ctx: AgentRuntimeContext): Promise<O>;
}

export interface AgentRuntimeContext {
  emit(e: Omit<AgentEvent, "runId" | "siteId" | "agent">): Promise<void>;
  llm: { strong: LLM; mid: LLM; fast: LLM };
  connectors: ConnectorRegistry;
  db: Db;
  storage: Storage;
  budget: { maxUsd: number; spentUsd(): number };
  signal: AbortSignal; // kill switch cancels runs
}

// ---------------------------------------------------------------------------
// Supporting types referenced by the section 21 contracts
// ---------------------------------------------------------------------------

export type AgentState =
  "idle" | "queued" | "thinking" | "working" | "waiting_approval" | "blocked" | "error";
export type ApprovalMode = "strict" | "standard" | "trusted";
export type SiteStatus = "scanning" | "onboarding" | "autopilot" | "paused";

export interface Site {
  id: string;
  orgId: string;
  url: string;
  domain: string;
  name: string;
  status: SiteStatus;
  autopilotEnabled: boolean;
  killSwitch: boolean;
  timezone: string;
  language: string;
  niche: string | null;
  approvalMode: ApprovalMode;
  trustMonthStarted: string | null; // ISO date
}

export interface SiteStack {
  host: string | null;
  framework: string | null;
  cms: string | null;
  database: string | null;
  builder: string | null;
  cdn: string | null;
  confidence: Record<string, number>;
  confirmed: boolean;
}

export interface Fact {
  key: string;
  value: unknown;
  sourceUrl?: string;
  confirmed: boolean;
}

export interface GscSummary {
  rows: { page: string; query: string; clicks: number; impressions: number; ctr: number; position: number }[];
  periodStart: string;
  periodEnd: string;
}

export interface OracleSummary {
  answers: {
    prompt: string;
    intent: string;
    isBrand: boolean;
    assistant: string;
    mentioned: boolean;
    citedUrls: string[];
    competitors: string[];
    answerText: string;
  }[];
}

// Page capture: one fetch or render of one URL as one user agent.
export interface ImageInfo {
  src: string;
  alt: string | null;
  decorative: boolean; // role=presentation or aria-hidden
  loading: string | null;
  naturalWidth?: number;
  renderedWidth?: number;
  belowFold?: boolean;
}

export interface LinkInfo {
  href: string; // absolute
  text: string;
  internal: boolean;
  inNav?: boolean;
  inFooter?: boolean;
}

export interface VideoInfo {
  src: string | null;
  autoplay: boolean;
  preload: string | null;
  poster: string | null;
}

export interface OverlayInfo {
  selector: string;
  coverage: number; // share of viewport, 0 to 1
  appearedAfterMs: number;
}

export interface PageCapture {
  ua: BotKey | "human";
  mode: "raw" | "rendered";
  url: string;
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  html: string;
  visibleText: string;
  wordCount: number;
  title: string | null;
  metaDescription: string | null;
  metaRobots: string | null;
  canonical: string | null;
  htmlLang: string | null;
  hreflang: { lang: string; href: string }[];
  h1: string[];
  headings: { level: number; text: string }[];
  images: ImageInfo[];
  videos: VideoInfo[];
  links: LinkInfo[];
  jsonld: unknown[];
  networkJson?: { url: string; body: unknown }[]; // JSON responses the public page itself called
  overlays?: OverlayInfo[];
  axeViolations?: {
    id: string;
    impact: string | null;
    nodes: number;
    help: string;
    /**
     * The exact elements and colours the check measured, for the violations where knowing them
     * makes a fix possible rather than a guess.
     *
     * Only the count used to be kept, so a contrast failure said "24 elements are hard to read" and
     * nothing about which colours they were. A fix then had to invent a replacement, which means
     * inventing a brand palette, so nineteen issues on one client sat open for want of data the
     * check had already measured and thrown away.
     */
    measured?: {
      selector: string;
      /** The text colour, as the browser computed it. */
      foreground?: string;
      /** What it sits on, as the browser computed it. */
      background?: string;
      /** How far apart they are. Readable body text needs 4.5. */
      ratio?: number;
      fontSizePx?: number;
      bold?: boolean;
    }[];
  }[];
  lighthouse?: { performance?: number; lcpMs?: number; cls?: number; inpMs?: number };
  screenshotPath?: string;
}

export type PageType = "home" | "product" | "project" | "location" | "blog" | "legal" | "other";

export interface CrawlPage {
  url: string;
  path: string;
  depth: number;
  status: number;
  pageType: PageType;
  inboundInternalLinks: number;
  raw: PageCapture; // our own UA, raw HTTP fetch
  rendered?: PageCapture; // headless browser, human view
  bots?: Partial<Record<BotKey, PageCapture>>; // Lens raw fetch per bot UA
}

export interface FetchedFile {
  url: string;
  status: number;
  body: string;
}

export interface CrawlResult {
  siteUrl: string;
  origin: string;
  startedAt: string;
  finishedAt: string;
  pages: CrawlPage[];
  robotsTxt?: FetchedFile;
  sitemap?: { sources: string[]; urls: { loc: string; lastmod?: string }[]; status: number };
  llmsTxt?: FetchedFile;
  notFoundProbes: { url: string; status: number; wordCount: number; title: string | null }[];
  hostVariants?: { requested: string; chain: { url: string; status: number }[] }[];
  brokenLinks?: { from: string; to: string; status: number; internal: boolean }[];
}

// ---------------------------------------------------------------------------
// Runtime services
// ---------------------------------------------------------------------------

export interface LLMRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
  /**
   * Ask the provider to keep the system text between calls. Worth it when the same large brief is sent
   * many times in a row, as it is when a page is built one section at a time: the brief is identical
   * every time and only the section changes.
   */
  cacheSystem?: boolean;
}

export interface LLMResponse {
  text: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
}

export interface LLM {
  model: string;
  complete(req: LLMRequest, signal?: AbortSignal): Promise<LLMResponse>;
}

export interface ConnectorRegistry {
  site(siteId: string): Promise<SiteConnector | null>;
  search(siteId: string, kind: SearchConnector["kind"]): Promise<SearchConnector | null>;
}

export type Db = SupabaseClient;

export interface Storage {
  put(bucket: string, path: string, body: string | Uint8Array, contentType: string): Promise<string>;
  get(bucket: string, path: string): Promise<Uint8Array | null>;
  signedUrl(bucket: string, path: string, expiresInSeconds?: number): Promise<string | null>;
}
