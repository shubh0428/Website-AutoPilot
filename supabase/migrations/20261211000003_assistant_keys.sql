-- Keys for the AI assistants Oracle asks, kept per site.
--
-- Until now these came from one set of environment variables shared by every client, which meant
-- one bill nobody could split, no way for a client to use their own account, and no way to add a
-- key without a deploy. They are credentials, so they go in the vault like every other key and only
-- the last four characters are kept in the open so an owner can recognise which key they pasted.

alter table public.connections drop constraint if exists connections_type_check;
alter table public.connections add constraint connections_type_check check (
  type = any (array[
    'github', 'vercel', 'netlify', 'cloudflare', 'wordpress', 'shopify', 'webflow', 'sanity',
    'contentful', 'strapi', 'database', 'gsc', 'bing', 'ga4', 'gbp', 'dns', 'edge', 'whatsapp',
    'email', 'crm', 'image_gen',
    -- One row per assistant, because each holds its own key and can be removed on its own.
    'ai_openai', 'ai_anthropic', 'ai_gemini', 'ai_perplexity', 'serp'
  ])
);
