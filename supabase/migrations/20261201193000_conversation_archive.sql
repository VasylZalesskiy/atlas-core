alter table public.atlas_requests
  add column if not exists provider_inbox_archived boolean not null default false,
  add column if not exists requester_inbox_archived boolean not null default false;

create or replace function public.atlas_archive_conversations(
  provider_ids uuid[], requester_ids uuid[], archive boolean
) returns void
language sql
set search_path = ''
as $$
  update public.atlas_requests
  set provider_inbox_archived = case
        when id = any(provider_ids) then archive else provider_inbox_archived end,
      requester_inbox_archived = case
        when id = any(requester_ids) then archive else requester_inbox_archived end
  where id = any(provider_ids) or id = any(requester_ids);
$$;

revoke all on function public.atlas_archive_conversations(uuid[], uuid[], boolean) from public, anon, authenticated;
grant execute on function public.atlas_archive_conversations(uuid[], uuid[], boolean) to service_role;
