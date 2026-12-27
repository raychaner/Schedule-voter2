begin;

alter table public.poll_members add column if not exists answer_saved_at timestamptz;
alter table public.poll_wechat_sessions add column if not exists merge_choices jsonb;
update public.poll_members set answer_saved_at = updated_at
  where answer_saved_at is null and (answers <> '{}'::jsonb or notes <> '{}'::jsonb);

alter table public.poll_profiles enable row level security;
alter table public.polls enable row level security;
alter table public.poll_members enable row level security;
alter table public.poll_wechat_sessions enable row level security;
revoke all on table public.poll_wechat_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.poll_wechat_sessions to service_role;

drop function if exists public.link_poll_wechat(text, text, text, text, text);

create or replace function public.link_poll_wechat(
  p_guest_id text, p_guest_hash text, p_openid text, p_token_hash text
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  guest public.poll_profiles%rowtype;
  account public.poll_profiles%rowtype;
  choices jsonb := '[]'::jsonb;
  first_login boolean;
begin
  -- Serialize logins for the same WeChat account, including its first binding.
  perform pg_advisory_xact_lock(hashtextextended(p_openid, 0));
  select * into guest from public.poll_profiles
    where id = p_guest_id and guest_token_hash = p_guest_hash and wechat_openid is null
    for update;
  if not found then return jsonb_build_object('status', 'expired'); end if;

  select * into account from public.poll_profiles where wechat_openid = p_openid for update;
  first_login := not found;
  if first_login then
    update public.poll_profiles set wechat_openid = p_openid, guest_token_hash = null, updated_at = now()
      where id = guest.id returning * into account;
  else
    update public.poll_wechat_sessions set merge_choices = null
      where profile_id = account.id and merge_choices is not null and created_at <= now() - interval '15 minutes';
    perform 1 from public.poll_members
      where member_id in (guest.id, account.id) order by id for update;

    select coalesce(jsonb_agg(jsonb_build_object(
      'memberId', target.id,
      'version', greatest(target.answer_version, source.answer_version) + 1,
      'guest', jsonb_build_object('answers', answers.guest_values, 'notes', notes.guest_values),
      'wechat', jsonb_build_object('answers', answers.wechat_values, 'notes', notes.wechat_values)
    )), '[]'::jsonb) into choices
      from public.poll_members source
      join public.poll_members target on target.poll_id = source.poll_id
      cross join lateral (
        select coalesce(jsonb_object_agg(entry.key, entry.value), '{}'::jsonb) as guest_values,
               coalesce(jsonb_object_agg(entry.key, target.answers -> entry.key), '{}'::jsonb) as wechat_values
          from jsonb_each(source.answers) entry where target.answers -> entry.key <> entry.value
      ) answers
      cross join lateral (
        select coalesce(jsonb_object_agg(entry.key, entry.value), '{}'::jsonb) as guest_values,
               coalesce(jsonb_object_agg(entry.key, target.notes -> entry.key), '{}'::jsonb) as wechat_values
          from jsonb_each(source.notes) entry where target.notes -> entry.key <> entry.value
      ) notes
      where source.member_id = guest.id and target.member_id = account.id
        and (answers.guest_values <> '{}'::jsonb or notes.guest_values <> '{}'::jsonb);

    if account.nickname = '临时访客' and guest.nickname <> '临时访客' then
      update public.poll_profiles set nickname = guest.nickname, updated_at = now()
        where id = account.id returning * into account;
    end if;

    with shared as (
      select target.id, source.answers, source.notes, source.answer_version,
             target.answer_saved_at is null or source.answer_saved_at > target.answer_saved_at as guest_is_newer,
             greatest(source.answer_saved_at, target.answer_saved_at) as latest_save
        from public.poll_members source
        join public.poll_members target on target.poll_id = source.poll_id
        where target.member_id = account.id and source.member_id = guest.id
    )
    update public.poll_members target set
      answers = case when shared.guest_is_newer then target.answers || shared.answers else shared.answers || target.answers end,
      notes = case when shared.guest_is_newer then target.notes || shared.notes else shared.notes || target.notes end,
      answer_version = greatest(target.answer_version, shared.answer_version) + 1,
      answer_saved_at = shared.latest_save,
      updated_at = now()
      from shared where target.id = shared.id;

    update public.poll_members source set
      member_id = account.id, nickname = account.nickname, answer_version = source.answer_version + 1, updated_at = now()
      where source.member_id = guest.id and not exists (
        select 1 from public.poll_members target where target.poll_id = source.poll_id and target.member_id = account.id
      );
    update public.poll_members set nickname = account.nickname, updated_at = now()
      where member_id = account.id and nickname <> account.nickname;
    delete from public.poll_members where member_id = guest.id;

    update public.polls set owner_id = account.id, edit_version = edit_version + 1, updated_at = now()
      where owner_id = guest.id;
    delete from public.poll_profiles where id = guest.id;
  end if;

  insert into public.poll_wechat_sessions (token_hash, profile_id, merge_choices)
    values (p_token_hash, account.id, nullif(choices, '[]'::jsonb));
  return jsonb_build_object('status', 'linked', 'firstLogin', first_login, 'conflictCount', jsonb_array_length(choices), 'profile', jsonb_build_object(
    'id', account.id, 'nickname', account.nickname, 'wechatLinked', true
  ));
end;
$$;

create or replace function public.resolve_poll_wechat_merge(p_profile_id text, p_token_hash text, p_preference text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  session public.poll_wechat_sessions%rowtype;
  stale_count integer;
begin
  if p_preference is null or p_preference not in ('latest', 'guest', 'wechat') then
    raise exception 'invalid conflict preference';
  end if;
  select * into session from public.poll_wechat_sessions
    where token_hash = p_token_hash and profile_id = p_profile_id for update;
  if not found or session.merge_choices is null then return jsonb_build_object('status', 'unavailable'); end if;

  update public.poll_wechat_sessions set merge_choices = null where token_hash = p_token_hash;
  if p_preference = 'latest' then return jsonb_build_object('status', 'resolved'); end if;
  if session.created_at <= now() - interval '15 minutes' then return jsonb_build_object('status', 'unavailable'); end if;

  perform 1 from public.poll_members member
    join jsonb_array_elements(session.merge_choices) choice on member.id = choice ->> 'memberId'
    where member.member_id = p_profile_id order by member.id for update of member;
  select count(*) into stale_count from jsonb_array_elements(session.merge_choices) choice
    left join public.poll_members member on member.id = choice ->> 'memberId' and member.member_id = p_profile_id
    where member.answer_version is distinct from (choice ->> 'version')::integer;
  if stale_count > 0 then return jsonb_build_object('status', 'stale'); end if;

  update public.poll_members member set
    answers = member.answers || (choice -> p_preference -> 'answers'),
    notes = member.notes || (choice -> p_preference -> 'notes'),
    answer_version = member.answer_version + 1, answer_saved_at = now(), updated_at = now()
    from jsonb_array_elements(session.merge_choices) choice
    where member.id = choice ->> 'memberId' and member.member_id = p_profile_id
      and (member.answers <> member.answers || (choice -> p_preference -> 'answers')
        or member.notes <> member.notes || (choice -> p_preference -> 'notes'));
  return jsonb_build_object('status', 'resolved');
end;
$$;

revoke all on function public.link_poll_wechat(text, text, text, text) from public, anon, authenticated;
grant execute on function public.link_poll_wechat(text, text, text, text) to service_role;
revoke all on function public.resolve_poll_wechat_merge(text, text, text) from public, anon, authenticated;
grant execute on function public.resolve_poll_wechat_merge(text, text, text) to service_role;

notify pgrst, 'reload schema';
commit;
