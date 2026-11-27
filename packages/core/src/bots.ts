// Bot user agents tested by Lens and allowed in generated robots.txt (spec section 13).
// Updated by the platform watch (trigger T11).

export type BotKey =
  | "googlebot"
  | "bingbot"
  | "oai_searchbot"
  | "chatgpt_user"
  | "gptbot"
  | "claude_searchbot"
  | "claude_user"
  | "claudebot"
  | "perplexitybot"
  | "perplexity_user"
  | "google_extended"
  | "applebot_extended";

export interface BotInfo {
  key: BotKey;
  token: string; // robots.txt User-agent token
  owner: string;
  purpose: "search" | "ai_search" | "ai_user" | "ai_training";
  userAgent: string; // header sent by Lens for the comparison fetch
}

export const BOTS: readonly BotInfo[] = [
  {
    key: "googlebot",
    token: "Googlebot",
    owner: "Google",
    purpose: "search",
    userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  },
  {
    key: "bingbot",
    token: "Bingbot",
    owner: "Microsoft",
    purpose: "search",
    userAgent: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  },
  {
    key: "oai_searchbot",
    token: "OAI-SearchBot",
    owner: "OpenAI",
    purpose: "ai_search",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
  },
  {
    key: "chatgpt_user",
    token: "ChatGPT-User",
    owner: "OpenAI",
    purpose: "ai_user",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  },
  {
    key: "gptbot",
    token: "GPTBot",
    owner: "OpenAI",
    purpose: "ai_training",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot",
  },
  {
    key: "claude_searchbot",
    token: "Claude-SearchBot",
    owner: "Anthropic",
    purpose: "ai_search",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-SearchBot/1.0; +https://www.anthropic.com)",
  },
  {
    key: "claude_user",
    token: "Claude-User",
    owner: "Anthropic",
    purpose: "ai_user",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Claude-User/1.0; +https://www.anthropic.com)",
  },
  {
    key: "claudebot",
    token: "ClaudeBot",
    owner: "Anthropic",
    purpose: "ai_training",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
  },
  {
    key: "perplexitybot",
    token: "PerplexityBot",
    owner: "Perplexity",
    purpose: "ai_search",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)",
  },
  {
    key: "perplexity_user",
    token: "Perplexity-User",
    owner: "Perplexity",
    purpose: "ai_user",
    userAgent:
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
  },
  {
    key: "google_extended",
    token: "Google-Extended",
    owner: "Google",
    purpose: "ai_training",
    // Google-Extended is a robots.txt token only; Google fetches with the normal Googlebot UA.
    userAgent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  },
  {
    key: "applebot_extended",
    token: "Applebot-Extended",
    owner: "Apple",
    purpose: "ai_training",
    // Applebot-Extended is a robots.txt token only; Apple fetches with the Applebot UA.
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  },
] as const;

export const BOT_BY_KEY: Record<BotKey, BotInfo> = Object.fromEntries(BOTS.map((b) => [b.key, b])) as Record<
  BotKey,
  BotInfo
>;

/** The bots Lens fetches in a free scan (spec section 22: human vs GPTBot vs Googlebot). */
export const FREE_SCAN_BOTS: BotKey[] = ["googlebot", "gptbot"];

/** Our own crawler identity for scans (spec section 17). */
export function ourUserAgent(appUrl = process.env.APP_URL ?? "https://autopilot-core.app"): string {
  const base = process.env.BOT_USER_AGENT ?? "AutopilotCoreBot/1.0";
  return `${base} (+${appUrl.replace(/\/$/, "")}/bot)`;
}

export const HUMAN_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
