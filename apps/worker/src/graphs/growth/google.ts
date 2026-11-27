// Google APIs Herald and Radar use beyond search: Business Profile reviews (T12, needs Google's API access
// approval) and the GA4 Admin API channel group for AI assistant visits (C06).
import type { GoogleAuth } from "@autopilot/connectors";

const GBP_SCOPE = "https://www.googleapis.com/auth/business.manage";
const ANALYTICS_EDIT_SCOPE = "https://www.googleapis.com/auth/analytics.edit";

export interface GbpReview {
  name: string; // accounts/{a}/locations/{l}/reviews/{id}
  reviewer?: { displayName?: string; isAnonymous?: boolean };
  starRating?: string;
  comment?: string;
  createTime?: string;
  reviewReply?: { comment?: string };
}

/** Newest reviews of one Business Profile location (first page, up to 50). */
export async function listGbpReviews(
  auth: GoogleAuth,
  accountId: string,
  locationId: string,
): Promise<GbpReview[]> {
  const url = `https://mybusiness.googleapis.com/v4/accounts/${encodeURIComponent(accountId)}/locations/${encodeURIComponent(locationId)}/reviews?pageSize=50&orderBy=updateTime%20desc`;
  const res = await auth.call<{ reviews?: GbpReview[] }>(GBP_SCOPE, "GET", url);
  return res.reviews ?? [];
}

export const AI_CHANNEL_GROUP = "AI assistants";
/** Sources counted as AI assistant visits (C06). */
export const AI_SOURCE_REGEX =
  "(chatgpt\\.com|perplexity\\.ai|gemini\\.google\\.com|copilot\\.microsoft\\.com|claude\\.ai)";

interface ChannelGroup {
  name?: string;
  displayName: string;
  description?: string;
  groupingRule: { displayName: string; expression: unknown }[];
  systemDefined?: boolean;
}

/**
 * Makes sure the GA4 property has a custom channel group "AI assistants": the default rules with an AI
 * assistants channel in front, so visits from ChatGPT, Perplexity, Gemini, Copilot and Claude show apart.
 */
export async function ensureAiChannelGroup(
  auth: GoogleAuth,
  propertyId: string,
): Promise<{ created: boolean; name: string | null }> {
  const base = `https://analyticsadmin.googleapis.com/v1alpha/properties/${encodeURIComponent(propertyId)}/channelGroups`;
  const { channelGroups = [] } = await auth.call<{ channelGroups?: ChannelGroup[] }>(
    ANALYTICS_EDIT_SCOPE,
    "GET",
    base,
  );
  const existing = channelGroups.find((g) => g.displayName === AI_CHANNEL_GROUP);
  if (existing) return { created: false, name: existing.name ?? null };
  const defaults = channelGroups.find((g) => g.systemDefined)?.groupingRule ?? [];
  const aiRule = {
    displayName: AI_CHANNEL_GROUP,
    expression: {
      andGroup: {
        filterExpressions: [
          {
            orGroup: {
              filterExpressions: [
                {
                  filter: {
                    fieldName: "eachScopeSource",
                    stringFilter: { matchType: "PARTIAL_REGEXP", value: AI_SOURCE_REGEX },
                  },
                },
              ],
            },
          },
        ],
      },
    },
  };
  const body: ChannelGroup = {
    displayName: AI_CHANNEL_GROUP,
    description: "Default channels plus visits from AI assistants (added by Autopilot)",
    groupingRule: [aiRule, ...defaults.filter((r) => r.displayName !== AI_CHANNEL_GROUP)].slice(0, 50),
  };
  const created = await auth.call<ChannelGroup>(ANALYTICS_EDIT_SCOPE, "POST", base, body);
  return { created: true, name: created.name ?? null };
}
