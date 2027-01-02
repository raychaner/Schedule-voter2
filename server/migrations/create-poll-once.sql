begin;

-- Existing polls and legacy requests without an idempotency key remain distinct.
alter table public.polls add column if not exists create_request_key varchar(64);
create unique index if not exists polls_create_request_unique on public.polls(create_request_key);

create or replace function public.create_poll_once(
  p_owner_id text, p_request_key text, p_code text, p_title text, p_dates jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  activity public.polls%rowtype;
  owner_name text;
begin
  select nickname into strict owner_name from public.poll_profiles
    where id = p_owner_id for share;
  insert into public.polls (owner_id, create_request_key, code, title, candidate_dates, is_demo)
    values (p_owner_id, p_request_key, p_code, p_title, p_dates, false)
    on conflict (create_request_key) do nothing
    returning * into activity;
  if found then
    insert into public.poll_members (poll_id, member_id, nickname)
      values (activity.id, p_owner_id, owner_name);
  else
    -- Separate statement sees the winning transaction after a concurrent retry.
    select * into activity from public.polls
      where create_request_key = p_request_key and owner_id = p_owner_id and not is_demo;
    if not found or activity.title <> p_title or activity.candidate_dates <> p_dates then
      return jsonb_build_object('status', 'conflict');
    end if;
  end if;
  return jsonb_build_object('status', 'created', 'poll', to_jsonb(activity) - 'create_request_key' - 'note',
    'members', (select jsonb_agg(to_jsonb(m) - 'notes') from public.poll_members m where m.poll_id = activity.id));
end;
$$;

revoke all on function public.create_poll_once(text,text,text,text,jsonb) from public, anon, authenticated;
grant execute on function public.create_poll_once(text,text,text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
