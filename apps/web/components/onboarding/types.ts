// Shapes shared by the onboarding wizard's server actions and client forms. No secrets ever cross this line:
// key forms send a secret up once, and nothing secret comes back.

export type ConnStatus = "not_connected" | "connecting" | "connected" | "needs_attention";

/** Keys stored in Vault through a token or password form. */
export type KeyKind =
  | "vercel"
  | "wordpress"
  | "shopify"
  | "webflow"
  | "sanity"
  | "contentful"
  | "strapi"
  | "bing"
  | "edge"
  | "ai_openai"
  | "ai_anthropic"
  | "ai_gemini"
  | "ai_perplexity"
  | "serp";

/** Access the client grants to our Google service account, then confirms with "I added it". */
export type MarkKind = "gsc" | "ga4" | "gbp";

export type TableLabel = "content" | "user" | "lead" | "payment" | "system";

/** One row of the database table map as the wizard shows it. Column names only, never row data. */
export interface MappedTable {
  table: string;
  label: TableLabel;
  reason: string;
  columns: string[];
  confirmed: boolean;
  key: string;
  publishColumn: string;
  slugColumn: string;
  urlPattern: string;
}

export interface TableChoice {
  table: string;
  label: TableLabel;
  key: string;
  publishColumn: string;
  slugColumn: string;
  urlPattern: string;
}

/** Non secret view of a connections row for the key cards. */
export interface ConnView {
  status: ConnStatus;
  meta: Record<string, unknown>;
}
