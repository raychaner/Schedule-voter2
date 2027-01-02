-- Run in an isolated database after loading the project schema and migrations.
begin;

do $$
declare
  signature text;
begin
  foreach signature in array array[
    'public.resolve_poll_session(text)', 'public.get_poll_home(text)',
    'public.read_poll_detail(text,text)', 'public.join_poll_detail(text,text)',
    'public.save_poll_answers(text,text,jsonb,text,boolean)', 'public.read_poll_avatar(text,text,text)'
  ] loop
    assert not has_function_privilege('anon', signature, 'EXECUTE'), signature;
    assert not has_function_privilege('authenticated', signature, 'EXECUTE'), signature;
    assert has_function_privilege('service_role', signature, 'EXECUTE'), signature;
    assert (select not p.prosecdef and 'search_path=pg_catalog, public' = any(p.proconfig)
      from pg_proc p where p.oid = signature::regprocedure), signature;
  end loop;
end;
$$;

insert into public.poll_profiles (id, nickname, guest_token_hash, wechat_openid, avatar_revision, avatar_data) values
  ('fast-owner', '发起人', null, 'fixture-openid', 'fixture-revision', 'dGVzdA=='),
  ('fast-guest', '已加入', 'fixture-guest-hash', null, null, null),
  ('fast-new', '刚加入', null, null, null, null),
  ('fast-outside', '其他人', null, null, null, null),
  ('fast-silent', '未提交', null, null, null, null);
insert into public.poll_wechat_sessions (token_hash, profile_id, merge_choices) values
  ('fixture-wechat-hash', 'fast-owner', '{"fixture":"private"}'),
  ('fixture-no-avatar-hash', 'fast-silent', null),
  ('fixture-guest-hash', 'fast-owner', null);

insert into public.polls (id, code, title, owner_id, is_demo, candidate_dates, date_tags, note, created_at) values
  ('fast-joined', '750001', '跨年投票', 'fast-owner', false,
    '["2030-01-04","2029-12-30","2029-12-31","2030-01-01","2030-01-02","2030-01-03"]',
    '{"2029-12-30":"周末"}', '历史活动备注', '2020-01-01T00:00:00Z'),
  ('fast-owned', '750002', '发起但未加入', 'fast-guest', false, '["2030-02-11"]', '{}', '', '2020-01-01T00:00:00Z'),
  ('fast-other', '750003', '其他投票', 'fast-outside', false, '["2030-02-11"]', '{}', '', '2020-01-01T00:00:01Z'),
  ('fast-demo', '750004', '演示投票', 'fast-guest', true, '["2030-02-11"]', '{}', '', '2020-01-01T00:00:02Z');
insert into public.poll_members (id, poll_id, member_id, nickname, answers, notes, answer_version, created_at) values
  ('fast-main-owner', 'fast-joined', 'fast-owner', '发起人',
    '{"2029-12-30":"free","2029-12-31":"free","2030-01-01":"tentative","2030-01-02":"busy","2030-01-03":"busy","2030-01-04":"busy"}',
    '{}', 1, '2020-01-01T00:00:00Z'),
  ('fast-main-guest', 'fast-joined', 'fast-guest', '已加入',
    '{"2029-12-30":"free","2030-01-01":"free","2030-01-02":"free","2030-01-03":"tentative","2030-01-04":"free"}',
    '{"2029-12-30":"历史逐日备注"}', 1, '2020-01-01T00:00:01Z'),
  ('fast-main-silent', 'fast-joined', 'fast-silent', '未提交', '{}', '{}', 0, '2020-01-01T00:00:01Z'),
  ('fast-other-owner', 'fast-other', 'fast-outside', '其他人', '{}', '{}', 0, '2020-01-01T00:00:01Z'),
  ('fast-demo-owner', 'fast-demo', 'fast-guest', '已加入', '{}', '{}', 0, '2020-01-01T00:00:02Z');

do $$
declare
  home jsonb;
  detail jsonb;
  joined jsonb;
  saved jsonb;
begin
  assert public.resolve_poll_session('missing') is null;
  assert public.resolve_poll_session('fixture-guest-hash') = '{"id":"fast-guest","nickname":"已加入"}';
  assert public.resolve_poll_session('fixture-wechat-hash') =
    '{"id":"fast-owner","nickname":"发起人","wechatLinked":true,"avatarRevision":"fixture-revision"}';
  assert public.resolve_poll_session('fixture-no-avatar-hash') =
    '{"id":"fast-silent","nickname":"未提交","wechatLinked":true}';
  delete from public.poll_wechat_sessions where token_hash = 'fixture-no-avatar-hash';
  assert public.resolve_poll_session('fixture-no-avatar-hash') is null;

  assert public.get_poll_home('fast-new') = '[]';
  home := public.get_poll_home('fast-guest');
  assert jsonb_array_length(home) = 2;
  assert home -> 0 = '{
    "id":"fast-owned","code":"750002","title":"发起但未加入","note":"","isDemo":false,
    "creator":"我","createdByMe":true,"memberCount":0,"submittedCount":0,"myAnswerSubmitted":false,
    "candidateDates":["2030-02-11"],"candidateLabel":"2月11日","allFreeDays":0,"previews":[]
  }'::jsonb;
  assert home -> 1 = '{
    "id":"fast-joined","code":"750001","title":"跨年投票","note":"","isDemo":false,
    "creator":"发起人","creatorAvatar":{"memberId":"fast-main-owner","revision":"fixture-revision"},
    "createdByMe":false,"memberCount":3,"submittedCount":2,"myAnswerSubmitted":true,
    "candidateDates":["2030-01-04","2029-12-30","2029-12-31","2030-01-01","2030-01-02","2030-01-03"],
    "candidateLabel":"2029年12月30日 – 2030年1月4日","allFreeDays":1,
    "previews":[
      {"dateKey":"2029-12-30","dateLabel":"2029/12/30","freeCount":2,"totalCount":2,"status":"free"},
      {"dateKey":"2030-01-01","dateLabel":"2030/1/1","freeCount":1,"totalCount":2,"status":"tentative"},
      {"dateKey":"2030-01-02","dateLabel":"2030/1/2","freeCount":1,"totalCount":2,"status":"busy"}
    ]
  }'::jsonb;
  assert jsonb_array_length(public.get_poll_home('fast-owner')) = 1;
  assert public.get_poll_home('fast-owner') #>> '{0,creator}' = '我';

  assert public.read_poll_detail('fast-new', 'fast-joined') is null;
  assert public.read_poll_detail('fast-guest', 'fast-demo') is null;
  assert public.read_poll_detail('fast-guest', 'fast-owned') is null;
  detail := public.read_poll_detail('fast-guest', 'fast-joined');
  assert detail #>> '{poll,title}' = '跨年投票';
  assert detail #> '{poll,date_tags}' = '{"2029-12-30":"周末"}';
  assert not ((detail -> 'poll') ?| array['note', 'create_request_key']);
  assert detail #>> '{members,0,id}' = 'fast-main-owner';
  assert detail #>> '{members,0,avatar_revision}' = 'fixture-revision';
  assert detail #>> '{members,1,id}' = 'fast-main-guest';
  assert detail #>> '{members,2,id}' = 'fast-main-silent';
  assert not exists (select 1 from jsonb_array_elements(detail -> 'members') member
    where member ?| array['notes', 'avatar_data', 'guest_token_hash', 'wechat_openid']);

  assert public.read_poll_avatar('fast-guest', 'fast-joined', 'fast-main-owner') = '{"avatar_data":"dGVzdA=="}';
  assert public.read_poll_avatar('fast-guest', 'fast-joined', 'fast-main-guest') = '{"avatar_data":null}';
  assert public.read_poll_avatar('fast-new', 'fast-joined', 'fast-main-owner') is null;
  assert public.read_poll_avatar('fast-guest', 'fast-joined', 'fast-other-owner') is null;
  assert public.read_poll_avatar('fast-guest', 'fast-demo', 'fast-demo-owner') is null;

  assert public.join_poll_detail('fast-new', 'bad') is null;
  assert public.join_poll_detail('fast-new', '750099') is null;
  assert public.join_poll_detail('fast-new', '750004') is null;
  assert public.join_poll_detail('fast-guest', '750001') = detail;
  joined := public.join_poll_detail('fast-new', '750001');
  assert joined = public.read_poll_detail('fast-new', 'fast-joined');
  assert jsonb_array_length(joined -> 'members') = 4;
  assert (select count(*) from public.poll_members where poll_id = 'fast-joined' and member_id = 'fast-new') = 1;
  assert public.join_poll_detail('fast-new', '750001') = joined;

  assert public.save_poll_answers('fast-guest', 'missing', '{}', '1', false) = '{"status":"missing"}';
  assert public.save_poll_answers('fast-guest', 'fast-demo', '{}', '0', false) = '{"status":"missing"}';
  assert public.save_poll_answers('fast-outside', 'fast-joined', '[]', '0', false) = '{"status":"forbidden"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', '{}', '01', false) = '{"status":"conflict"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', '{}', null, false) = '{"status":"conflict"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', null, '1', false) = '{"status":"invalid"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', '[]', '1', false) = '{"status":"invalid"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', '{"2029-12-25":"free"}', '1', false) = '{"status":"invalid"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', '{"2029-12-30":null}', '1', false) = '{"status":"invalid"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', '{"2029-12-30":"invalid"}', '1', false) = '{"status":"invalid"}';

  saved := public.save_poll_answers('fast-guest', 'fast-joined', '{"2029-12-30":"busy"}', '1', true);
  assert saved = public.read_poll_detail('fast-guest', 'fast-joined');
  assert saved #> '{members,1,answers}' = '{"2029-12-30":"busy"}';
  assert saved #>> '{members,1,answer_version}' = '2';
  assert (select notes from public.poll_members where id = 'fast-main-guest') = '{"2029-12-30":"历史逐日备注"}';
  assert public.save_poll_answers('fast-guest', 'fast-joined', '{}', '1', true) = '{"status":"conflict"}';
  saved := public.save_poll_answers('fast-guest', 'fast-joined', '{}', '2', false);
  assert saved #>> '{members,1,answer_version}' = '3';
  assert (select notes from public.poll_members where id = 'fast-main-guest') = '{"2029-12-30":"历史逐日备注"}';

  saved := public.save_poll_answers('fast-guest', 'fast-joined', '{}', '3', true);
  assert saved #> '{members,1,answers}' = '{}';
  assert saved #>> '{members,1,answer_version}' = '4';
  assert (select notes = '{}'::jsonb and answer_saved_at is not null and answer_saved_at = updated_at
    from public.poll_members where id = 'fast-main-guest');
  assert public.join_poll_detail('fast-guest', '750001') = saved;
  assert public.get_poll_home('fast-guest') #> '{1,myAnswerSubmitted}' = 'false';
  assert public.get_poll_home('fast-guest') #> '{1,submittedCount}' = '1';
end;
$$;

rollback;
