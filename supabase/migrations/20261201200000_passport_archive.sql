alter table public.atlas_passports add column if not exists archived_at timestamptz;

alter table public.atlas_requests
  alter column passport_id drop not null,
  add column if not exists archived_provider_account_id uuid,
  add column if not exists archived_requester_account_id uuid,
  add column if not exists archived_provider_name text,
  add column if not exists archived_requester_name text,
  drop constraint atlas_requests_passport_id_fkey,
  add constraint atlas_requests_passport_id_fkey foreign key (passport_id)
    references public.atlas_passports(id) on delete set null;

create or replace function atlas_internal.preserve_deleted_passport_threads()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.atlas_requests
     set archived_provider_account_id = old.account_id,
         archived_provider_name = old.display_name,
         owner_contact = null
   where passport_id = old.id;
  update public.atlas_requests
     set archived_requester_account_id = old.account_id,
         archived_requester_name = old.display_name
   where requester_passport_id = old.id;
  return old;
end;
$$;
revoke all on function atlas_internal.preserve_deleted_passport_threads() from public, anon, authenticated;

create trigger atlas_preserve_deleted_passport_threads
before delete on public.atlas_passports
for each row execute function atlas_internal.preserve_deleted_passport_threads();

drop policy "atlas passports public read" on public.atlas_passports;
create policy "atlas passports public read" on public.atlas_passports
for select using (archived_at is null);
create policy "atlas archived passports owner or account read" on public.atlas_passports
for select to authenticated using (
  owner_id = (select auth.uid()) or atlas_internal.has_account_access(account_id)
);

create policy "atlas archived opportunity visibility" on public.atlas_opportunities
as restrictive for select using (
  exists (
    select 1 from public.atlas_passports p
    where p.id = passport_id and p.archived_at is null
  )
  or owner_id = (select auth.uid())
  or case when (select auth.uid()) is not null
    then atlas_internal.has_passport_access(passport_id) else false end
);

create policy "atlas passport must be archived to delete" on public.atlas_passports
as restrictive for delete to authenticated using (archived_at is not null);

create or replace function atlas_internal.require_active_request_passports()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform id from public.atlas_passports
    where id in (new.passport_id, new.requester_passport_id)
    order by id for share;
  if exists (select 1 from public.atlas_passports
    where id in (new.passport_id, new.requester_passport_id) and archived_at is not null)
  then
    raise exception 'passport-archived';
  end if;
  return new;
end;
$$;
revoke all on function atlas_internal.require_active_request_passports() from public, anon, authenticated;

create trigger atlas_require_active_request_passports
before insert on public.atlas_requests
for each row execute function atlas_internal.require_active_request_passports();
