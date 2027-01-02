-- Run in an isolated test database after schema and create-poll-once.sql.
begin;
do $$
declare
  first_result jsonb;
  retry jsonb;
  dates jsonb := '["2030-02-11"]';
begin
  assert not has_function_privilege('anon', 'public.create_poll_once(text,text,text,text,jsonb)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.create_poll_once(text,text,text,text,jsonb)', 'EXECUTE');
  assert has_function_privilege('service_role', 'public.create_poll_once(text,text,text,text,jsonb)', 'EXECUTE');
  insert into poll_profiles(id, nickname) values ('test-owner', '发起人'), ('test-other', '其他人');
  first_result := create_poll_once('test-owner', 'req-a', '123456', '测试', dates);
  retry := create_poll_once('test-owner', 'req-a', '123457', '测试', dates);
  assert first_result = retry and retry #>> '{poll,code}' = '123456';
  assert jsonb_array_length(retry -> 'members') = 1;
  assert retry #>> '{members,0,member_id}' = 'test-owner';
  assert not ((retry -> 'poll') ? 'create_request_key');
  assert create_poll_once('test-owner', 'req-a', '123458', '修改', dates) ->> 'status' = 'conflict';
  assert create_poll_once('test-other', 'req-a', '123458', '测试', dates) ->> 'status' = 'conflict';
  begin
    perform create_poll_once('test-owner', 'req-b', '123456', '测试', dates);
    raise exception 'expected duplicate code';
  exception when unique_violation then null;
  end;
  perform create_poll_once('test-owner', 'req-b', '123458', '测试', dates);
  perform create_poll_once('test-owner', null, '123459', '测试', dates);
  perform create_poll_once('test-owner', null, '123460', '测试', dates);
  assert (select count(*) from polls where owner_id = 'test-owner') = 4;
  assert (select count(*) from poll_members where member_id = 'test-owner') = 4;
end;
$$;

-- A member insert failure must also roll back the newly allocated poll.
alter table poll_members add constraint test_failure check (member_id <> 'test-other');
do $$
begin
  begin
    perform create_poll_once('test-other', 'req-c', '123461', '回滚', '["2030-02-11"]');
    raise exception 'expected member insert failure';
  exception when check_violation then null;
  end;
  assert not exists (select 1 from polls where create_request_key = 'req-c');
end;
$$;
rollback;
