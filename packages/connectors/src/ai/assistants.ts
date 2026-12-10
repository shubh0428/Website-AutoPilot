// AI assistant connectors for Oracle (spec section 13): official APIs with live web search first.
// Every client returns the answer text and the URLs it cited. No consumer app scraping, no CAPTCHA bypass.
import type { Fetch } from "../search/google-auth";

export type AssistantKey = "openai" | "anthropic" | "gemini" | "perplexity" | "google_ai_overview";

export interface AssistantAnswer {
  text: string;
  citedUrls: string[];
  model: string;
  isMock: boolean;
  /**
   * What the question cost, when the assistant tells us.
   *
   * Asking an assistant costs money like any other model call, and a run that reports nothing is
   * read as a run that cost nothing. Not every assistant reports usage, so this stays optional, but
   * where it is reported it must be counted.
   */
  usage?: { tokensIn: number; tokensOut: number };
}

export interface Assistant {
  key: AssistantKey;
  ask(prompt: string, opts?: { signal?: AbortSignal; location?: string }): Promise<AssistantAnswer>;
}

const uniq = (xs: (string | undefined | null)[]) => [
  ...new Set(xs.filter((x): x is string => !!x && /^https?:\/\//.test(x))),
];
const urlsIn = (text: string) => uniq(text.match(/https?:\/\/[^\s)\]"'>]+/g) ?? []);

async function post<T>(
  f: Fetch,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const res = await f(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok)
    throw Object.assign(new Error(`${new URL(url).host} answered ${res.status}`), { status: res.status });
  return (await res.json()) as T;
}

/** OpenAI Responses API with the web search tool. */
export class OpenAIAssistant implements Assistant {
  readonly key = "openai" as const;
  constructor(
    private apiKey: string,
    private model = process.env.OPENAI_MODEL ?? "gpt-5.5",
    private f: Fetch = fetch,
  ) {}
  async ask(prompt: string, opts: { signal?: AbortSignal } = {}): Promise<AssistantAnswer> {
    const j = await post<{
      output?: {
        type: string;
        content?: { type: string; text?: string; annotations?: { type: string; url?: string }[] }[];
      }[];
    }>(
      this.f,
      "https://api.openai.com/v1/responses",
      { authorization: `Bearer ${this.apiKey}` },
      { model: this.model, input: prompt, tools: [{ type: "web_search" }] },
      opts.signal,
    );
    const parts = (j.output ?? [])
      .filter((o) => o.type === "message")
      .flatMap((o) => o.content ?? [])
      .filter((c) => c.type === "output_text");
    const text = parts.map((p) => p.text ?? "").join("\n");
    return {
      text,
      citedUrls: uniq(parts.flatMap((p) => (p.annotations ?? []).map((a) => a.url))),
      model: this.model,
      isMock: false,
    };
  }
}

/** Perplexity Sonar: answers come with a citations list. */
export class PerplexityAssistant implements Assistant {
  readonly key = "perplexity" as const;
  constructor(
    private apiKey: string,
    private model = "sonar",
    private f: Fetch = fetch,
  ) {}
  async ask(prompt: string, opts: { signal?: AbortSignal } = {}): Promise<AssistantAnswer> {
    const j = await post<{
      choices: { message: { content: string } }[];
      citations?: string[];
      search_results?: { url: string }[];
    }>(
      this.f,
      "https://api.perplexity.ai/chat/completions",
      { authorization: `Bearer ${this.apiKey}` },
      { model: this.model, messages: [{ role: "user", content: prompt }] },
      opts.signal,
    );
    const text = j.choices[0]?.message.content ?? "";
    return {
      text,
      citedUrls: uniq([...(j.citations ?? []), ...(j.search_results ?? []).map((s) => s.url)]),
      model: this.model,
      isMock: false,
    };
  }
}

/** Gemini with grounding on Google Search. */
export class GeminiAssistant implements Assistant {
  readonly key = "gemini" as const;
  constructor(
    private apiKey: string,
    private model = process.env.GEMINI_MODEL ?? "gemini-2.5-flash",
    private f: Fetch = fetch,
  ) {}
  async ask(prompt: string, opts: { signal?: AbortSignal } = {}): Promise<AssistantAnswer> {
    const j = await post<{
      candidates?: {
        content?: { parts?: { text?: string }[] };
        groundingMetadata?: { groundingChunks?: { web?: { uri?: string } }[] };
      }[];
    }>(
      this.f,
      `https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`,
      { "x-goog-api-key": this.apiKey },
      { contents: [{ parts: [{ text: prompt }] }], tools: [{ google_search: {} }] },
      opts.signal,
    );
    const c = j.candidates?.[0];
    const text = (c?.content?.parts ?? []).map((p) => p.text ?? "").join("");
    return {
      text,
      citedUrls: uniq((c?.groundingMetadata?.groundingChunks ?? []).map((g) => g.web?.uri)),
      model: this.model,
      isMock: false,
    };
  }
}

/** Claude with the web search tool. */
export class AnthropicAssistant implements Assistant {
  readonly key = "anthropic" as const;
  constructor(
    private apiKey: string,
    private model = process.env.MODEL_MID ?? "claude-sonnet-5-5",
    private f: Fetch = fetch,
  ) {}
  async ask(prompt: string, opts: { signal?: AbortSignal } = {}): Promise<AssistantAnswer> {
    const j = await post<{
      content: {
        type: string;
        text?: string;
        citations?: { url?: string }[];
        content?: { url?: string }[];
      }[];
      usage?: {
        input_tokens?: number;
        output_tokens?: number;
        cache_creation_input_tokens?: number;
        cache_read_input_tokens?: number;
      };
    }>(
      this.f,
      "https://api.anthropic.com/v1/messages",
      { "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
      {
        model: this.model,
        max_tokens: 1500,
        messages: [{ role: "user", content: prompt }],
        tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }],
      },
      opts.signal,
    );
    const text = j.content
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join("");
    const cited = j.content.flatMap((b) => [
      ...(b.citations ?? []).map((c) => c.url),
      ...(b.type === "web_search_tool_result" ? (b.content ?? []).map((c) => c.url) : []),
    ]);
    return {
      text,
      citedUrls: uniq([...cited, ...urlsIn(text)]),
      model: this.model,
      isMock: false,
      usage: {
        tokensIn:
          (j.usage?.input_tokens ?? 0) +
          (j.usage?.cache_creation_input_tokens ?? 0) +
          (j.usage?.cache_read_input_tokens ?? 0),
        tokensOut: j.usage?.output_tokens ?? 0,
      },
    };
  }
}

/** Google AI Overviews through a SERP data provider (DataForSEO). Only where its terms allow. */
export class AiOverviewAssistant implements Assistant {
  readonly key = "google_ai_overview" as const;
  constructor(
    private login: string,
    private password: string,
    private f: Fetch = fetch,
  ) {}
  async ask(
    prompt: string,
    opts: { signal?: AbortSignal; location?: string } = {},
  ): Promise<AssistantAnswer> {
    const auth = Buffer.from(`${this.login}:${this.password}`).toString("base64");
    const j = await post<{
      tasks?: {
        result?: {
          items?: {
            type: string;
            markdown?: string;
            references?: { url?: string }[];
            items?: { text?: string }[];
          }[];
        }[];
      }[];
    }>(
      this.f,
      "https://api.dataforseo.com/v3/serp/google/organic/live/advanced",
      { authorization: `Basic ${auth}` },
      [
        {
          keyword: prompt,
          location_name: opts.location ?? "United States",
          language_code: "en",
          load_async_ai_overview: true,
        },
      ],
      opts.signal,
    );
    const overview = j.tasks?.[0]?.result?.[0]?.items?.find((i) => i.type === "ai_overview");
    const text = overview?.markdown ?? (overview?.items ?? []).map((i) => i.text ?? "").join("\n");
    return {
      text: text ?? "",
      citedUrls: uniq((overview?.references ?? []).map((r) => r.url)),
      model: "dataforseo:ai_overview",
      isMock: false,
    };
  }
}

/**
 * Mock assistant (ORACLE_MOCK=1): deterministic sample answers so the pipeline runs without keys.
 * Rows it produces are stored with ai_runs.is_mock = true and shown as "Sample answer", never as real data.
 */
export class MockAssistant implements Assistant {
  constructor(
    readonly key: AssistantKey,
    private readonly sample: { brand: string; competitors: string[]; brandUrl: string },
  ) {}
  async ask(prompt: string): Promise<AssistantAnswer> {
    const branded = prompt.toLowerCase().includes(this.sample.brand.toLowerCase());
    const [c1 = "Example Studio", c2 = "Sample Interiors"] = this.sample.competitors;
    const text = branded
      ? `Sample answer: ${this.sample.brand} is one option people mention, alongside ${c1}.`
      : `Sample answer: people often recommend ${c1} and ${c2} for this.`;
    const citedUrls = branded
      ? [this.sample.brandUrl, `https://${c1.toLowerCase().replace(/\W+/g, "")}.example/`]
      : [`https://${c1.toLowerCase().replace(/\W+/g, "")}.example/`];
    return { text, citedUrls, model: `mock:${this.key}`, isMock: true };
  }
}

export interface AssistantKeys {
  OPENAI_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  GEMINI_API_KEY?: string;
  PERPLEXITY_API_KEY?: string;
  SERP_API_LOGIN?: string;
  SERP_API_PASSWORD?: string;
}

/** The assistants Oracle can ask with the keys available. */
export function assistantsFrom(env: AssistantKeys, f: Fetch = fetch): Assistant[] {
  const out: Assistant[] = [];
  if (env.OPENAI_API_KEY) out.push(new OpenAIAssistant(env.OPENAI_API_KEY, undefined, f));
  if (env.ANTHROPIC_API_KEY) out.push(new AnthropicAssistant(env.ANTHROPIC_API_KEY, undefined, f));
  if (env.GEMINI_API_KEY) out.push(new GeminiAssistant(env.GEMINI_API_KEY, undefined, f));
  if (env.PERPLEXITY_API_KEY) out.push(new PerplexityAssistant(env.PERPLEXITY_API_KEY, undefined, f));
  if (env.SERP_API_LOGIN && env.SERP_API_PASSWORD)
    out.push(new AiOverviewAssistant(env.SERP_API_LOGIN, env.SERP_API_PASSWORD, f));
  return out;
}
