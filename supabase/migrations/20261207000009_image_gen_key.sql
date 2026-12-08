-- The client's own image generation key, stored the same way as every other client key.
--
-- Designs need pictures. The key that generates them belongs to the site owner, not to us, so it is
-- taken on the Design tab and stored in Supabase Vault. Only the vault id and the last four
-- characters are kept on the connection row, so the key itself can never be read back by a browser.
--
-- This adds one more connection type, 'image_gen', to the list the connections table accepts.

alter table public.connections
  drop constraint if exists connections_type_check;

alter table public.connections
  add constraint connections_type_check check (type in (
    'github', 'vercel', 'netlify', 'cloudflare', 'wordpress', 'shopify', 'webflow', 'sanity', 'contentful',
    'strapi', 'database', 'gsc', 'bing', 'ga4', 'gbp', 'dns', 'edge', 'whatsapp', 'email', 'crm',
    'image_gen'
  ));

comment on constraint connections_type_check on public.connections is
  'Platforms and services a site can be connected to. image_gen holds the owner''s image generation key.';
