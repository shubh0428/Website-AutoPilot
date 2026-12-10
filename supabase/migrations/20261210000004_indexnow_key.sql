-- Each site gets its own IndexNow key.
--
-- IndexNow is how Bing, Yandex and others are told a page changed, instead of waiting to be crawled.
-- It needs no account and no credential: a site picks a key, serves it as a text file at its own
-- root, and that file is the proof the site owns the key. So this is not a secret, it is published
-- on purpose, and it belongs next to the site rather than in the vault.
--
-- One shared key across every client would have been wrong: the file has to sit at each client's own
-- root, and sharing one would let any client's file vouch for another's pages.

alter table public.sites
  add column if not exists indexnow_key text;

comment on column public.sites.indexnow_key is
  'This site''s IndexNow key, served publicly at https://<domain>/<key>.txt. Not a secret.';

-- Give every site that does not have one a key now, so nothing has to be done by hand later.
update public.sites
set indexnow_key = replace(gen_random_uuid()::text, '-', '')
where indexnow_key is null;

alter table public.sites
  alter column indexnow_key set default replace(gen_random_uuid()::text, '-', '');
