alter table public.atlas_requests
  add column if not exists provider_inbox_removed boolean not null default false,
  add column if not exists requester_inbox_removed boolean not null default false;

create or replace function public.atlas_remove_conversations(
  provider_ids uuid[], requester_ids uuid[], remove_for_everyone boolean
) returns void
language sql
set search_path = ''
as $$
  update public.atlas_requests
  set provider_inbox_removed = provider_inbox_removed or remove_for_everyone or id = any(provider_ids),
      requester_inbox_removed = requester_inbox_removed or remove_for_everyone or id = any(requester_ids)
  where id = any(provider_ids) or id = any(requester_ids);
$$;

revoke all on function public.atlas_remove_conversations(uuid[], uuid[], boolean) from public, anon, authenticated;
grant execute on function public.atlas_remove_conversations(uuid[], uuid[], boolean) to service_role;
