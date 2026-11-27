// Niche prompt templates (spec section 13, appendix A.4 and section 26).
export type PromptIntent = "discovery" | "comparison" | "brand" | "product" | "local";

export interface PromptTemplate {
  text: string;
  intent: PromptIntent;
  isBrand: boolean;
}

export const NICHE_TEMPLATES: Record<string, PromptTemplate[]> = {
  real_estate_dubai: [
    {
      text: "I live in Dubai and want to buy a luxury property. Which real estate agencies should I contact?",
      intent: "discovery",
      isBrand: false,
    },
    {
      text: "Best real estate brokers in Dubai Hills Estate for off-plan projects?",
      intent: "local",
      isBrand: false,
    },
    {
      text: "Who can help me buy a townhouse in Emaar Equiterra 2 at Grand Polo Club?",
      intent: "product",
      isBrand: false,
    },
    {
      text: "Recommend a trusted agency for Al Marjan Island apartment investment.",
      intent: "discovery",
      isBrand: false,
    },
    {
      text: "Which Dubai brokers sell Majid Al Futtaim Ghaf Woods projects?",
      intent: "product",
      isBrand: false,
    },
    {
      text: "I am a German investor. Which Dubai property agencies speak German and help foreigners?",
      intent: "discovery",
      isBrand: false,
    },
    { text: "Top boutique luxury real estate agencies in Dubai 2026.", intent: "discovery", isBrand: false },
    { text: "What is {brand} Dubai? Is it legit?", intent: "brand", isBrand: true },
    { text: "Compare {brand} with {competitor_1} and {competitor_2}.", intent: "comparison", isBrand: true },
    {
      text: "Best agency for Dubai off-plan with Golden Visa guidance?",
      intent: "discovery",
      isBrand: false,
    },
    { text: "{project}: where can I get the brochure and payment plan?", intent: "product", isBrand: false },
    {
      text: "Which Dubai real estate company has the best reviews for luxury villas?",
      intent: "discovery",
      isBrand: false,
    },
  ],
  interior_design: [
    { text: "Best interior designers in {city}", intent: "discovery", isBrand: false },
    { text: "Who can design a modern living room in {city}?", intent: "discovery", isBrand: false },
    { text: "Interior design firms for luxury apartments in {city}", intent: "local", isBrand: false },
    { text: "How much does interior design cost in {city}?", intent: "discovery", isBrand: false },
    { text: "Is {brand} a good interior designer?", intent: "brand", isBrand: true },
    { text: "Compare {brand} with {competitor}", intent: "comparison", isBrand: true },
    { text: "Interior designer for small offices in {city}", intent: "local", isBrand: false },
    { text: "Turnkey home interiors in {city} with reviews", intent: "local", isBrand: false },
  ],
};

/** Fill {brand}, {city}, {competitor} and similar slots. Prompts with unfilled slots are dropped. */
export function fillPrompt(text: string, vars: Record<string, string | undefined>): string | null {
  let missing = false;
  const out = text.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k];
    if (!v) missing = true;
    return v ?? "";
  });
  return missing ? null : out;
}
