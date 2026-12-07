-- Where rendered design options and their screenshots live.
--
-- Private, like every other bucket here. The dashboard reaches them through signed links, so a preview
-- can never be guessed at or shared by accident. Paths always begin with the site id, which is what the
-- policies below rely on to keep one client's designs away from another's.

insert into storage.buckets (id, name, public)
select 'design', 'design', false
where not exists (select 1 from storage.buckets where id = 'design');

-- Members of the organisation that owns the site may read that site's designs. Nobody else can, and
-- nobody writes through the dashboard at all: only the worker, which uses the service role.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'storage' and tablename = 'objects' and policyname = 'design_read_own_site'
  ) then
    create policy design_read_own_site on storage.objects for select to authenticated
      using (
        bucket_id = 'design'
        and exists (
          select 1 from public.sites s
          where s.id::text = split_part(storage.objects.name, '/', 1)
            and private.is_org_member(s.org_id)
        )
      );
  end if;
end;
$$;
