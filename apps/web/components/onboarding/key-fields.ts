import type { KeyKind, MarkKind } from "./types";

// Form fields for each key the wizard asks for. Secret fields are password inputs; their values go to the
// server action once and are stored in Vault. Everything else is saved on the connection as plain settings.

export interface KeyField {
  name: string;
  label: string;
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
  help?: string;
  /** Prefill from the site, e.g. its URL. */
  prefill?: "site_url" | "route" | "property";
  options?: { value: string; label: string }[];
}

export interface KeyFormSpec {
  how: string[];
  fields: KeyField[];
}

const HEADLESS_EXTRA: KeyField[] = [
  {
    name: "rebuild_hook_url",
    label: "Rebuild hook",
    optional: true,
    placeholder: "https://api.vercel.com/v1/integrations/deploy/...",
    help: "Called after a publish or rollback so your site rebuilds.",
  },
  {
    name: "url_pattern",
    label: "Page address pattern",
    optional: true,
    placeholder: "https://example.com/blog/{slug}",
  },
];

export const KEY_FORMS: Record<KeyKind, KeyFormSpec> = {
  vercel: {
    how: [
      "In Vercel, open Account settings, then Tokens, and create a token limited to the team that owns this site.",
      "Copy the project id from the project's Settings, General page. It starts with prj_.",
    ],
    fields: [
      { name: "token", label: "Vercel token", secret: true },
      { name: "project_id", label: "Project id", placeholder: "prj_..." },
      { name: "team_id", label: "Team id", optional: true, placeholder: "team_..." },
    ],
  },
  wordpress: {
    how: [
      "In WordPress, open Users, then your profile, then Application Passwords, and create one named Autopilot Core.",
      "Use a user with the Editor role. Install and activate the Autopilot helper plugin so agents can edit titles and schema.",
    ],
    fields: [
      { name: "site_url", label: "WordPress site address", prefill: "site_url" },
      { name: "username", label: "User name" },
      { name: "app_password", label: "Application password", secret: true },
      {
        name: "rest_root",
        label: "REST address",
        optional: true,
        placeholder: "https://example.com/?rest_route=",
        help: "Only for sites without pretty permalinks.",
      },
    ],
  },
  shopify: {
    how: [
      "In Shopify admin, open Settings, then Apps and sales channels, then Develop apps, and create an app.",
      "Give it only these Admin API scopes: read and write products, content and themes. Never customers or orders. Install it and copy the Admin API access token.",
    ],
    fields: [
      { name: "shop", label: "Store address", placeholder: "studio-nord.myshopify.com" },
      { name: "token", label: "Admin API access token", secret: true },
      { name: "storefront_origin", label: "Custom domain", optional: true, prefill: "site_url" },
    ],
  },
  webflow: {
    how: [
      "In Webflow, open Site settings, then Apps and integrations, then API access, and generate a site token.",
      "Give it read and write access to CMS, Pages and Sites, nothing else.",
    ],
    fields: [
      { name: "token", label: "Site token", secret: true },
      { name: "site_id", label: "Site id", help: "Shown in Site settings, General." },
    ],
  },
  sanity: {
    how: ["In sanity.io/manage, open your project, then API, then Tokens, and add an Editor token."],
    fields: [
      { name: "token", label: "API token", secret: true },
      { name: "project_id", label: "Project id" },
      { name: "dataset", label: "Dataset", placeholder: "production" },
      ...HEADLESS_EXTRA,
    ],
  },
  contentful: {
    how: ["In Contentful, open Settings, then CMA tokens, and create a personal access token."],
    fields: [
      { name: "token", label: "Management token", secret: true },
      { name: "space_id", label: "Space id" },
      { name: "environment_id", label: "Environment", optional: true, placeholder: "master" },
      { name: "locale", label: "Locale", optional: true, placeholder: "en-US" },
      ...HEADLESS_EXTRA,
    ],
  },
  strapi: {
    how: [
      "In Strapi, open Settings, then API Tokens, and create a custom token limited to your content types.",
    ],
    fields: [
      { name: "token", label: "API token", secret: true },
      { name: "api_base", label: "Strapi address", placeholder: "https://cms.example.com" },
      { name: "collections", label: "Content collections", placeholder: "articles, pages" },
      {
        name: "strapi_version",
        label: "Strapi version",
        options: [
          { value: "5", label: "Strapi 5" },
          { value: "4", label: "Strapi 4" },
        ],
      },
      ...HEADLESS_EXTRA,
    ],
  },
  ai_openai: {
    how: [
      "Open platform.openai.com, then API keys, and create a key.",
      "It stays your account, so you see what it costs and can revoke it whenever you like.",
    ],
    fields: [{ name: "api_key", label: "OpenAI API key", secret: true }],
  },
  ai_anthropic: {
    how: [
      "Open console.anthropic.com, then API keys, and create a key.",
      "It stays your account, so you see what it costs and can revoke it whenever you like.",
    ],
    fields: [{ name: "api_key", label: "Anthropic API key", secret: true }],
  },
  ai_gemini: {
    how: [
      "Open aistudio.google.com, then Get API key.",
      "This is the key for asking Gemini questions. The picture key on the Design tab is separate.",
    ],
    fields: [{ name: "api_key", label: "Gemini API key", secret: true }],
  },
  ai_perplexity: {
    how: [
      "Open perplexity.ai, then Settings, then API, and generate a key.",
      "It stays your account, so you see what it costs and can revoke it whenever you like.",
    ],
    fields: [{ name: "api_key", label: "Perplexity API key", secret: true }],
  },
  serp: {
    how: [
      "Create a DataForSEO account and copy the login and password from its dashboard.",
      "Without it, rankings come from Search Console's own average position, which is free but is not a live search result.",
    ],
    fields: [
      { name: "login", label: "DataForSEO login" },
      { name: "password", label: "DataForSEO password", secret: true },
    ],
  },
  bing: {
    how: [
      "Open Bing Webmaster Tools and import your site from Search Console, or add it by hand.",
      "Open Settings, then API access, and generate an API key.",
    ],
    fields: [{ name: "api_key", label: "Bing Webmaster API key", secret: true }],
  },
  edge: {
    how: [
      "Only needed when your site builder locks the code. In Cloudflare, open My profile, then API tokens, and create a token with Workers Scripts: Edit and Workers KV Storage: Edit on the account, and Workers Routes: Edit on your domain's zone. Nothing else.",
      "Create a Workers KV namespace for the edge settings and copy its id.",
    ],
    fields: [
      { name: "token", label: "Cloudflare API token", secret: true },
      { name: "account_id", label: "Account id" },
      { name: "zone_id", label: "Zone id", help: "On your domain's Overview page in Cloudflare." },
      { name: "kv_namespace_id", label: "KV namespace id" },
      { name: "route_pattern", label: "Route", prefill: "route" },
      {
        name: "origin",
        label: "Builder address",
        placeholder: "https://studio-nord.base44.app",
        help: "Where your builder serves the site before your domain points at it.",
      },
    ],
  },
};

export const CMS_PLATFORMS: { kind: KeyKind; label: string }[] = [
  { kind: "wordpress", label: "WordPress" },
  { kind: "shopify", label: "Shopify" },
  { kind: "webflow", label: "Webflow" },
  { kind: "sanity", label: "Sanity" },
  { kind: "contentful", label: "Contentful" },
  { kind: "strapi", label: "Strapi" },
];

export const MARK_FORMS: Record<MarkKind, KeyFormSpec> = {
  gsc: {
    how: [
      "Open Google Search Console and choose this site's property.",
      "Open Settings, then Users and permissions, then Add user.",
      "Add the email below with Full permission. You can remove it in one click at any time.",
    ],
    fields: [
      {
        name: "property",
        label: "Property",
        prefill: "property",
        help: "Domain properties start with sc-domain:.",
      },
    ],
  },
  ga4: {
    how: [
      "Open Google Analytics, then Admin, then Property access management.",
      "Add the email below as a Viewer.",
      "Copy the property id from Admin, Property details. It is a number.",
    ],
    fields: [{ name: "property_id", label: "Property id", placeholder: "312345678" }],
  },
  gbp: {
    how: [
      "Open your Google Business Profile, then Business profile settings, then Managers.",
      "Add the email below as a Manager.",
    ],
    fields: [
      { name: "account_id", label: "Account id", optional: true },
      {
        name: "location_id",
        label: "Location id",
        optional: true,
        help: "Herald can find these once access works.",
      },
    ],
  },
};
