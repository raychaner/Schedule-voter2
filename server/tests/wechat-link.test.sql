-- Run against an empty test database after applying the schema and link-poll-wechat.sql.
begin;

do $$
declare
  result jsonb;
begin
  assert not has_function_privilege('anon', 'public.link_poll_wechat(text,text,text,text)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.link_poll_wechat(text,text,text,text)', 'EXECUTE');
  assert has_function_privilege('service_role', 'public.link_poll_wechat(text,text,text,text)', 'EXECUTE');
  assert not has_function_privilege('anon', 'public.resolve_poll_wechat_merge(text,text,text)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.resolve_poll_wechat_merge(text,text,text)', 'EXECUTE');
  assert has_function_privilege('service_role', 'public.resolve_poll_wechat_merge(text,text,text)', 'EXECUTE');
  assert (select count(*) from pg_class where relrowsecurity and oid in (
    'public.poll_profiles'::regclass, 'public.polls'::regclass, 'public.poll_members'::regclass, 'public.poll_wechat_sessions'::regclass
  )) = 4;

  insert into poll_profiles (id, nickname, guest_token_hash) values
    ('account-before-binding', '虚构微信昵称', 'account-guest-hash'),
    ('guest-before-merge', '虚构游客昵称', 'other-guest-hash');

  insert into polls (id, code, title, owner_id, candidate_dates) values
    ('common', '123456', '共同的虚构统计表', 'guest-before-merge', '["2030-03-01", "2030-03-02", "2030-03-03"]'),
    ('guest-only', '123457', '游客单独发起', 'guest-before-merge', '["2030-03-01"]'),
    ('account-only', '123458', '微信账号单独发起', 'account-before-binding', '["2030-03-01"]');

  insert into poll_members (id, poll_id, member_id, nickname, answers, notes, answer_version) values
    ('target-member', 'common', 'account-before-binding', '虚构微信昵称', '{"2030-03-01":"free","2030-03-02":"tentative"}', '{"2030-03-01":"微信虚构备注"}', 4),
    ('source-member', 'common', 'guest-before-merge', '虚构游客昵称', '{"2030-03-01":"busy","2030-03-03":"free"}', '{"2030-03-01":"游客虚构备注","2030-03-03":"仅游客备注"}', 7),
    ('guest-own-member', 'guest-only', 'guest-before-merge', '虚构游客昵称', '{}', '{}', 0),
    ('account-own-member', 'account-only', 'account-before-binding', '虚构微信昵称', '{}', '{}', 0);

  update poll_members set answer_saved_at = now() - interval '2 hours', updated_at = now() where id = 'target-member';
  update poll_members set answer_saved_at = now() - interval '1 hour', updated_at = now() - interval '1 hour' where id = 'source-member';

  result := link_poll_wechat('account-before-binding', 'account-guest-hash', 'fixture-openid', 'first-session-hash');
  assert result ->> 'status' = 'linked';
  assert (result ->> 'firstLogin')::boolean is true;
  assert result #>> '{profile,id}' = 'account-before-binding';
  assert exists (select 1 from poll_profiles where id = 'account-before-binding' and guest_token_hash is null);

  result := link_poll_wechat('guest-before-merge', 'other-guest-hash', 'fixture-openid', 'second-session-hash');
  assert result ->> 'status' = 'linked' and (result ->> 'conflictCount')::int = 1;
  assert (result ->> 'firstLogin')::boolean is false;
  assert (select count(*) from poll_members) = 3;
  assert (select count(*) from poll_members where member_id = 'account-before-binding') = 3;
  assert (select count(*) from polls where owner_id = 'account-before-binding') = 3;
  assert exists (select 1 from poll_members where id = 'target-member' and answer_version = 8
    and answers = '{"2030-03-01":"busy","2030-03-02":"tentative","2030-03-03":"free"}'::jsonb
    and notes = '{"2030-03-01":"游客虚构备注","2030-03-03":"仅游客备注"}'::jsonb);
  assert exists (select 1 from poll_members where id = 'guest-own-member' and nickname = '虚构微信昵称' and answer_version = 1);
  assert (select count(*) from poll_wechat_sessions where profile_id = 'account-before-binding') = 2;

  result := link_poll_wechat('guest-before-merge', 'other-guest-hash', 'fixture-openid', 'stale-session-hash');
  assert result ->> 'status' = 'expired';

  result := resolve_poll_wechat_merge('account-before-binding', 'first-session-hash', 'wechat');
  assert result ->> 'status' = 'unavailable';
  result := resolve_poll_wechat_merge('account-before-binding', 'second-session-hash', 'wechat');
  assert result ->> 'status' = 'resolved';
  assert exists (select 1 from poll_members where id = 'target-member' and answer_version = 9
    and answers = '{"2030-03-01":"free","2030-03-02":"tentative","2030-03-03":"free"}'::jsonb
    and notes = '{"2030-03-01":"微信虚构备注","2030-03-03":"仅游客备注"}'::jsonb);
  result := resolve_poll_wechat_merge('account-before-binding', 'second-session-hash', 'guest');
  assert result ->> 'status' = 'unavailable';

  insert into poll_profiles (id, nickname, guest_token_hash) values ('third-guest', '临时访客', 'third-guest-hash');
  insert into poll_members (id, poll_id, member_id, nickname, answers, answer_saved_at) values
    ('third-member', 'common', 'third-guest', '临时访客', '{"2030-03-01":"tentative"}', now() - interval '45 minutes');
  result := link_poll_wechat('third-guest', 'third-guest-hash', 'fixture-openid', 'third-session-hash');
  assert result ->> 'status' = 'linked' and (result ->> 'conflictCount')::int = 1;
  assert exists (select 1 from poll_members where id = 'target-member' and answers ->> '2030-03-01' = 'free');
  assert (select count(*) from poll_members where poll_id = 'common') = 1;

  update poll_members set answers = answers || '{"2030-03-02":"busy"}'::jsonb,
    answer_version = answer_version + 1, answer_saved_at = now() where id = 'target-member';
  result := resolve_poll_wechat_merge('account-before-binding', 'third-session-hash', 'guest');
  assert result ->> 'status' = 'stale';
  assert exists (select 1 from poll_members where id = 'target-member'
    and answers = '{"2030-03-01":"free","2030-03-02":"busy","2030-03-03":"free"}'::jsonb);
  assert exists (select 1 from poll_wechat_sessions where token_hash = 'third-session-hash' and merge_choices is null);
end;
$$;

rollback;
