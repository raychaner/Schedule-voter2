begin;

alter table public.poll_profiles enable row level security;
alter table public.polls enable row level security;
alter table public.poll_members enable row level security;
alter table public.poll_wechat_sessions enable row level security;
revoke all on table public.poll_wechat_sessions from public, anon, authenticated;
grant select, insert, delete on table public.poll_wechat_sessions to service_role;

create or replace function public.link_poll_wechat(
  p_guest_id text, p_guest_hash text, p_openid text, p_token_hash text, p_preference text
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  guest public.poll_profiles%rowtype;
  account public.poll_profiles%rowtype;
  conflicts integer;
  first_login boolean;
begin
  if p_preference is not null and p_preference not in ('guest', 'wechat') then
    raise exception 'invalid conflict preference';
  end if;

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
    perform 1 from public.poll_members
      where member_id in (guest.id, account.id) order by id for update;

    select count(*) into conflicts
      from public.poll_members source
      join public.poll_members target on target.poll_id = source.poll_id
      where source.member_id = guest.id and target.member_id = account.id
        and exists (
          select 1 from jsonb_each(source.answers) entry
            where target.answers -> entry.key <> entry.value
          union all
          select 1 from jsonb_each(source.notes) entry
            where target.notes -> entry.key <> entry.value
        );
    if conflicts > 0 and p_preference is null then
      return jsonb_build_object('status', 'conflict', 'conflictCount', conflicts);
    end if;

    if account.nickname = '临时访客' and guest.nickname <> '临时访客' then
      update public.poll_profiles set nickname = guest.nickname, updated_at = now()
        where id = account.id returning * into account;
    end if;

    update public.poll_members target set
      answers = case when p_preference = 'guest' then target.answers || source.answers else source.answers || target.answers end,
      notes = case when p_preference = 'guest' then target.notes || source.notes else source.notes || target.notes end,
      answer_version = greatest(target.answer_version, source.answer_version) + 1,
      updated_at = now()
      from public.poll_members source
      where target.member_id = account.id and source.member_id = guest.id and target.poll_id = source.poll_id;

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

  insert into public.poll_wechat_sessions (token_hash, profile_id) values (p_token_hash, account.id);
  return jsonb_build_object('status', 'linked', 'firstLogin', first_login, 'profile', jsonb_build_object(
    'id', account.id, 'nickname', account.nickname, 'wechatLinked', true
  ));
end;
$$;

revoke all on function public.link_poll_wechat(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.link_poll_wechat(text, text, text, text, text) to service_role;

notify pgrst, 'reload schema';
commit;
