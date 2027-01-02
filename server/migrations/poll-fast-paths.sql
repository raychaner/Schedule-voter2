begin;

create or replace function public.resolve_poll_session(p_token_hash text)
returns jsonb
language sql stable
security invoker
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select jsonb_build_object('id', p.id, 'nickname', p.nickname)
      from public.poll_profiles p where p.guest_token_hash = p_token_hash),
    (select jsonb_strip_nulls(jsonb_build_object(
      'id', p.id, 'nickname', p.nickname, 'wechatLinked', true,
      'avatarRevision', nullif(p.avatar_revision, '')
    ))
      from public.poll_wechat_sessions s
      join public.poll_profiles p on p.id = s.profile_id
      where s.token_hash = p_token_hash)
  );
$$;

create or replace function public.get_poll_home(p_profile_id text)
returns jsonb
language sql stable
security invoker
set search_path = pg_catalog, public
as $$
  with visible as (
    select p.id from public.polls p
      where p.owner_id = p_profile_id and not p.is_demo
    union
    select m.poll_id from public.poll_members m
      join public.polls p on p.id = m.poll_id and not p.is_demo
      where m.member_id = p_profile_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id, 'code', p.code, 'title', p.title, 'note', '', 'isDemo', p.is_demo,
      'creator', case when p.owner_id = p_profile_id then '我' else coalesce(owner_member.nickname, '') end,
      'createdByMe', p.owner_id = p_profile_id,
      'memberCount', totals.member_count, 'submittedCount', totals.submitted_count,
      'myAnswerSubmitted', totals.my_submitted,
      'candidateDates', p.candidate_dates,
      'candidateLabel', coalesce(labels.first_label || case when bounds.first_date <> bounds.last_date
        then ' – ' || labels.last_label else '' end, ''),
      'allFreeDays', totals.all_free_days, 'previews', totals.previews
    ) || case when nullif(owner_profile.avatar_revision, '') is not null then jsonb_build_object(
      'creatorAvatar', jsonb_build_object('memberId', owner_member.id, 'revision', owner_profile.avatar_revision)
    ) else '{}'::jsonb end
    order by p.created_at desc, p.id desc
  ), '[]'::jsonb)
  from visible v
  join public.polls p on p.id = v.id
  left join public.poll_members owner_member on owner_member.poll_id = p.id and owner_member.member_id = p.owner_id
  left join public.poll_profiles owner_profile on owner_profile.id = owner_member.member_id
  cross join lateral (
    select min(date_key) as first_date, max(date_key) as last_date
      from jsonb_array_elements_text(p.candidate_dates) as dates(date_key)
  ) bounds
  cross join lateral (
    select left(bounds.first_date, 4) <> left(bounds.last_date, 4) as cross_year
  ) span
  cross join lateral (
    select
      case when span.cross_year then split_part(bounds.first_date, '-', 1)::integer || '年' else '' end
        || split_part(bounds.first_date, '-', 2)::integer || '月' || split_part(bounds.first_date, '-', 3)::integer || '日' as first_label,
      case when span.cross_year then split_part(bounds.last_date, '-', 1)::integer || '年' else '' end
        || split_part(bounds.last_date, '-', 2)::integer || '月' || split_part(bounds.last_date, '-', 3)::integer || '日' as last_label
  ) labels
  cross join lateral (
    with member_answers as (
      select m.member_id, m.answers from public.poll_members m where m.poll_id = p.id
    ), counts as (
      select count(*) as member_count,
        count(*) filter (where answers <> '{}'::jsonb) as submitted_count,
        coalesce(bool_or(answers <> '{}'::jsonb) filter (where member_id = p_profile_id), false) as my_submitted
        from member_answers
    ), votes as (
      select entry.key,
        count(*) filter (where entry.value = '"free"'::jsonb) as free_count,
        bool_or(entry.value = '"tentative"'::jsonb) as has_tentative,
        bool_or(entry.value = '"busy"'::jsonb) as has_busy
        from member_answers cross join lateral jsonb_each(answers) entry
        group by entry.key
    ), day_summaries as (
      select dates.date_key, coalesce(votes.free_count, 0) as free_count, counts.submitted_count,
        case when votes.has_busy then 'busy'
             when votes.has_tentative then 'tentative'
             when counts.submitted_count > 0 and votes.free_count = counts.submitted_count then 'free'
        end as status
        from jsonb_array_elements_text(p.candidate_dates) as dates(date_key)
        cross join counts left join votes on votes.key = dates.date_key
    ), previews as (
      select date_key, free_count, submitted_count, status,
        case status when 'free' then 0 when 'tentative' then 1 else 2 end as rank
        from day_summaries where status is not null
        order by rank, free_count desc, date_key limit 3
    )
    select counts.*,
      (select count(*) from day_summaries where status = 'free') as all_free_days,
      coalesce((select jsonb_agg(jsonb_build_object(
        'dateKey', date_key,
        'dateLabel', case when span.cross_year then left(date_key, 4) || '/' else '' end
          || split_part(date_key, '-', 2)::integer || '/' || split_part(date_key, '-', 3)::integer,
        'freeCount', free_count, 'totalCount', submitted_count, 'status', status
      ) order by rank, free_count desc, date_key) from previews), '[]'::jsonb) as previews
      from counts
  ) totals;
$$;

create or replace function public.read_poll_detail(p_profile_id text, p_poll_id text)
returns jsonb
language sql stable
security invoker
set search_path = pg_catalog, public
as $$
  select jsonb_build_object(
    'poll', jsonb_build_object(
      'id', p.id, 'code', p.code, 'title', p.title, 'owner_id', p.owner_id, 'is_demo', p.is_demo,
      'candidate_dates', p.candidate_dates, 'date_tags', p.date_tags, 'edit_version', p.edit_version,
      'created_at', p.created_at, 'updated_at', p.updated_at
    ),
    'members', (
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'poll_id', m.poll_id, 'member_id', m.member_id, 'nickname', m.nickname,
        'answers', m.answers, 'answer_version', m.answer_version,
        'created_at', m.created_at, 'updated_at', m.updated_at, 'avatar_revision', profile.avatar_revision
      ) order by m.created_at, m.id)
      from public.poll_members m join public.poll_profiles profile on profile.id = m.member_id
      where m.poll_id = p.id
    )
  )
  from public.polls p
  where p.id = p_poll_id and not p.is_demo
    and exists (select 1 from public.poll_members viewer where viewer.poll_id = p.id and viewer.member_id = p_profile_id);
$$;

create or replace function public.join_poll_detail(p_profile_id text, p_code text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  activity_id text;
  member_name text;
begin
  if p_code is null or p_code !~ '^[0-9]{6}$' then return null; end if;
  select p.id into activity_id from public.polls p where p.code = p_code and not p.is_demo;
  if not found then return null; end if;

  -- Keep the profile in place while joining, including during an account merge.
  select nickname into member_name from public.poll_profiles where id = p_profile_id for share;
  if not found then return null; end if;
  insert into public.poll_members (poll_id, member_id, nickname)
    values (activity_id, p_profile_id, member_name)
    on conflict (poll_id, member_id) do nothing;

  return public.read_poll_detail(p_profile_id, activity_id);
end;
$$;

create or replace function public.save_poll_answers(
  p_profile_id text, p_poll_id text, p_answers jsonb, p_expected_version text, p_remove_notes boolean
) returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  dates jsonb;
  member_row_id text;
  current_version integer;
  saved_at timestamptz;
begin
  select candidate_dates into dates from public.polls where id = p_poll_id and not is_demo;
  if not found then return jsonb_build_object('status', 'missing'); end if;

  select id, answer_version into member_row_id, current_version from public.poll_members
    where poll_id = p_poll_id and member_id = p_profile_id;
  if not found then return jsonb_build_object('status', 'forbidden'); end if;
  if current_version::text is distinct from p_expected_version then
    return jsonb_build_object('status', 'conflict');
  end if;

  if jsonb_typeof(p_answers) is distinct from 'object' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if exists (select 1 from jsonb_each(p_answers) entry
    where not (dates ? entry.key) or entry.value not in ('"free"'::jsonb, '"tentative"'::jsonb, '"busy"'::jsonb)) then
    return jsonb_build_object('status', 'invalid');
  end if;

  saved_at := clock_timestamp();
  update public.poll_members set
    answers = p_answers,
    notes = case when p_remove_notes and p_answers = '{}'::jsonb then '{}'::jsonb else notes end,
    answer_version = current_version + 1, answer_saved_at = saved_at, updated_at = saved_at
    where id = member_row_id and member_id = p_profile_id and answer_version = current_version;
  if not found then return jsonb_build_object('status', 'conflict'); end if;

  return public.read_poll_detail(p_profile_id, p_poll_id);
end;
$$;

create or replace function public.read_poll_avatar(p_profile_id text, p_poll_id text, p_member_id text)
returns jsonb
language sql stable
security invoker
set search_path = pg_catalog, public
as $$
  select jsonb_build_object('avatar_data', profile.avatar_data)
  from public.polls p
  join public.poll_members target on target.poll_id = p.id and target.id = p_member_id
  join public.poll_profiles profile on profile.id = target.member_id
  where p.id = p_poll_id and not p.is_demo
    and exists (select 1 from public.poll_members viewer where viewer.poll_id = p.id and viewer.member_id = p_profile_id);
$$;

revoke all on function public.resolve_poll_session(text), public.get_poll_home(text),
  public.read_poll_detail(text, text), public.join_poll_detail(text, text),
  public.save_poll_answers(text, text, jsonb, text, boolean), public.read_poll_avatar(text, text, text)
  from public, anon, authenticated;
grant execute on function public.resolve_poll_session(text), public.get_poll_home(text),
  public.read_poll_detail(text, text), public.join_poll_detail(text, text),
  public.save_poll_answers(text, text, jsonb, text, boolean), public.read_poll_avatar(text, text, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
