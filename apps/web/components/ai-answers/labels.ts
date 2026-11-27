export const ASSISTANTS = [
  "openai",
  "anthropic",
  "gemini",
  "perplexity",
  "google_ai_overview",
  "google_ai_mode",
  "copilot",
] as const;
export type Assistant = (typeof ASSISTANTS)[number];

export const ASSISTANT_LABEL: Record<Assistant, string> = {
  openai: "ChatGPT",
  anthropic: "Claude",
  gemini: "Gemini",
  perplexity: "Perplexity",
  google_ai_overview: "Google AI Overviews",
  google_ai_mode: "Google AI Mode",
  copilot: "Copilot",
};

export const INTENTS = ["discovery", "comparison", "brand", "product", "local"] as const;
export type Intent = (typeof INTENTS)[number];

export const INTENT_LABEL: Record<Intent, string> = {
  discovery: "Discovery",
  comparison: "Comparison",
  brand: "Brand",
  product: "Product",
  local: "Local",
};

export interface AnswerCellData {
  assistant: Assistant;
  text: string;
  mentioned: boolean;
  position: number | null;
  citedDomains: string[];
  isMock: boolean;
  runAt: string;
}

export interface PromptRow {
  id: string;
  text: string;
  intent: Intent;
  isBrand: boolean;
  answers: Partial<Record<Assistant, AnswerCellData>>;
}
