-- Billing columns are written only by the Stripe webhook (service role). Signed in owners and admins may
-- change the workspace name and, on the agency plan, the white label settings.
revoke update on public.orgs from authenticated;
grant update (name, white_label) on public.orgs to authenticated;

create or replace function private.white_label_needs_agency()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.white_label is distinct from old.white_label and new.plan <> 'agency'
     and coalesce((select auth.role()) = 'service_role', false) is false then
    raise exception 'white label is part of the agency plan' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger orgs_white_label_plan before update of white_label on public.orgs
  for each row execute function private.white_label_needs_agency();

notify pgrst, 'reload schema';
