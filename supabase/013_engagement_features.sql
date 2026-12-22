-- =====================================================================
-- JAMB Prep Academy - Migration 013: engagement features
--   * weak-topic report and "practice my weak topics"
--   * daily challenge, streaks, weekly leaderboard
--   * practice by year (past questions) and saved (bookmarked) questions
--   * questions can belong to a topic (set it in the question editor or CSV)
-- Run AFTER 012. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Small additions
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists leaderboard_opt_out boolean not null default false;
grant update (leaderboard_opt_out) on public.profiles to authenticated;

create table if not exists public.bookmarks (
  student_id uuid not null references public.profiles(id) on delete cascade,
  question_id bigint not null references public.questions(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (student_id, question_id)
);
alter table public.bookmarks enable row level security;
drop policy if exists "Read own bookmarks" on public.bookmarks;
create policy "Read own bookmarks" on public.bookmarks for select to authenticated using (student_id = auth.uid());

-- ---------------------------------------------------------------------
-- 2. Practice by year and/or topics (also used by "practice my weak topics")
-- ---------------------------------------------------------------------
create or replace function public.start_custom(
  p_subject_id bigint, p_year int, p_topic_ids bigint[], p_count int, p_minutes int, p_title text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_attempt bigint; v_total int; v_title text;
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;
  if p_subject_id is null and coalesce(cardinality(p_topic_ids), 0) = 0 then
    raise exception 'Choose a subject or some topics';
  end if;
  p_count   := least(greatest(coalesce(p_count, 20), 1), 60);
  p_minutes := least(greatest(coalesce(p_minutes, 20), 1), 120);
  v_title := coalesce(nullif(trim(p_title), ''),
    coalesce((select name from public.subjects where id = p_subject_id), 'Practice')
    || case when p_year is not null then ' ' || p_year else '' end || ' practice');

  insert into public.exam_attempts
    (student_id, exam_title, total_questions, score, started_at, mode, subject_id, duration_seconds, status)
  values (v_uid, v_title, 0, 0, now(), 'practice', p_subject_id, p_minutes * 60, 'in_progress')
  returning id into v_attempt;

  insert into public.exam_answers (attempt_id, question_id)
  select v_attempt, q.id
  from public.questions q
  join public.question_answers qa on qa.question_id = q.id
  where q.is_published
    and (p_subject_id is null or q.subject_id = p_subject_id)
    and (p_year is null or q.question_year = p_year)
    and (coalesce(cardinality(p_topic_ids), 0) = 0 or q.topic_id = any (p_topic_ids))
    and public.has_feature_access(q.subject_id, 'exams')
  order by random()
  limit p_count;

  get diagnostics v_total = row_count;
  if v_total = 0 then raise exception 'No questions match that choice yet'; end if;
  update public.exam_attempts set total_questions = v_total where id = v_attempt;
  return public.get_exam(v_attempt);
end;
$$;

create or replace function public.question_years(p_subject_id bigint)
returns int[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct q.question_year order by q.question_year desc), '{}')
  from public.questions q
  join public.question_answers qa on qa.question_id = q.id
  where q.subject_id = p_subject_id and q.is_published and q.question_year is not null
    and public.has_feature_access(q.subject_id, 'exams');
$$;

-- ---------------------------------------------------------------------
-- 3. Weak topics: where the student loses marks (last 90 days, at least 3 answers)
-- ---------------------------------------------------------------------
create or replace function public.my_weak_topics()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'topic_id', r.topic_id, 'subject_id', r.subject_id, 'subject', r.subject, 'topic', r.topic,
           'total', r.total, 'correct', r.correct, 'accuracy', r.acc) order by r.acc, r.total desc), '[]'::jsonb)
  from (
    select coalesce(t.id, 0) as topic_id, q.subject_id, s.name as subject, coalesce(t.name, 'General') as topic,
           count(*) as total, count(*) filter (where ea.is_correct) as correct,
           round(100.0 * count(*) filter (where ea.is_correct) / count(*))::int as acc
    from public.exam_answers ea
    join public.exam_attempts a on a.id = ea.attempt_id and a.student_id = auth.uid()
         and a.status = 'submitted' and a.submitted_at > now() - interval '90 days'
    join public.questions q on q.id = ea.question_id
    join public.subjects s on s.id = q.subject_id
    left join public.topics t on t.id = q.topic_id
    group by coalesce(t.id, 0), q.subject_id, s.name, coalesce(t.name, 'General')
    having count(*) >= 3
    order by acc, total desc
    limit 8) r;
$$;

-- ---------------------------------------------------------------------
-- 4. Points, streaks, daily challenge, leaderboard (weeks run Monday to Sunday, Lagos time)
--    Points: 2 per correct answer, 10 per finished lesson, 10 per finished daily challenge
-- ---------------------------------------------------------------------
create or replace function public._week_start()
returns timestamptz language sql stable as $$
  select date_trunc('week', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
$$;

create or replace function public._week_xp(p_uid uuid)
returns int language sql stable security definer set search_path = public as $$
  select (coalesce((select count(*) from public.exam_answers ea
                     join public.exam_attempts a on a.id = ea.attempt_id
                    where a.student_id = p_uid and a.status = 'submitted' and ea.is_correct
                      and a.submitted_at >= public._week_start()), 0) * 2
        + coalesce((select count(*) from public.lesson_progress lp
                     where lp.student_id = p_uid and lp.completed and lp.updated_at >= public._week_start()), 0) * 10
        + coalesce((select count(*) from public.exam_attempts a
                     where a.student_id = p_uid and a.mode = 'daily' and a.status = 'submitted'
                       and a.submitted_at >= public._week_start()), 0) * 10)::int;
$$;

create or replace function public._short_name(p text)
returns text language sql immutable as $$
  select coalesce(nullif(split_part(trim(coalesce(p, '')), ' ', 1), ''), 'Student')
      || coalesce(' ' || left(nullif(split_part(trim(coalesce(p, '')), ' ', 2), ''), 1) || '.', '');
$$;

create or replace function public.start_daily()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid(); v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_att public.exam_attempts%rowtype; v_id bigint; v_n int;
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;
  select * into v_att from public.exam_attempts
   where student_id = v_uid and mode = 'daily'
     and (started_at at time zone 'Africa/Lagos')::date = v_today
   order by id desc limit 1;
  if v_att.id is not null then
    if v_att.status = 'in_progress' then return public.get_exam(v_att.id); end if;
    raise exception 'You have already done today''s challenge. Come back tomorrow!';
  end if;

  insert into public.exam_attempts
    (student_id, exam_title, total_questions, score, started_at, mode, subject_id, duration_seconds, status)
  values (v_uid, 'Daily challenge', 0, 0, now(), 'daily', null, 600, 'in_progress')
  returning id into v_id;

  insert into public.exam_answers (attempt_id, question_id)
  select v_id, q.id from public.questions q
  join public.question_answers qa on qa.question_id = q.id
  where q.is_published and public.has_feature_access(q.subject_id, 'exams')
  order by random() limit 5;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'No questions are available yet'; end if;
  update public.exam_attempts set total_questions = v_n where id = v_id;
  return public.get_exam(v_id);
end;
$$;

create or replace function public.daily_status()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v uuid := auth.uid(); v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_att public.exam_attempts%rowtype; v_cur int; v_best int;
begin
  select * into v_att from public.exam_attempts
   where student_id = v and mode = 'daily' and (started_at at time zone 'Africa/Lagos')::date = v_today
   order by id desc limit 1;
  with days as (
    select (submitted_at at time zone 'Africa/Lagos')::date as d from public.exam_attempts
     where student_id = v and status = 'submitted' and submitted_at is not null
    union
    select (updated_at at time zone 'Africa/Lagos')::date from public.lesson_progress
     where student_id = v and completed),
  g as (select d, d - (row_number() over (order by d))::int as grp from days),
  runs as (select grp, count(*) as len, max(d) as last_d from g group by grp)
  select coalesce(max(len) filter (where last_d >= v_today - 1), 0), coalesce(max(len), 0)
    into v_cur, v_best from runs;
  return jsonb_build_object('done', coalesce(v_att.status = 'submitted', false), 'in_progress', coalesce(v_att.status = 'in_progress', false),
                            'streak', v_cur, 'best', v_best, 'week_xp', public._week_xp(v));
end;
$$;

create or replace function public.leaderboard()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_ws timestamptz := public._week_start(); v_res jsonb;
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;
  with act as (
    select student_id from public.exam_attempts where status = 'submitted' and submitted_at >= v_ws
    union
    select student_id from public.lesson_progress where completed and updated_at >= v_ws),
  pts as (
    select p.id, p.full_name, p.leaderboard_opt_out as hide, public._week_xp(p.id) as xp
    from public.profiles p join act on act.student_id = p.id where p.role = 'student'),
  ranked as (select id, full_name, hide, xp, rank() over (order by xp desc) as rk from pts where xp > 0)
  select jsonb_build_object(
    'top', (select coalesce(jsonb_agg(jsonb_build_object('rank', t.rk, 'name', public._short_name(t.full_name),
                    'xp', t.xp, 'me', t.id = v_uid) order by t.rk, t.full_name), '[]'::jsonb)
            from (select * from ranked where not hide order by rk, full_name limit 10) t),
    'me', (select jsonb_build_object('rank', rk, 'xp', xp) from ranked where id = v_uid))
  into v_res;
  return v_res;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Saved questions. Answers are shown only for questions the student has already
--    finished in a submitted test, so saving a question cannot be used to peek mid-exam.
-- ---------------------------------------------------------------------
create or replace function public.toggle_bookmark(p_question bigint)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if not exists (select 1 from public.questions where id = p_question and is_published) then
    raise exception 'Question not available';
  end if;
  if exists (select 1 from public.bookmarks where student_id = auth.uid() and question_id = p_question) then
    delete from public.bookmarks where student_id = auth.uid() and question_id = p_question;
    return false;
  end if;
  insert into public.bookmarks (student_id, question_id) values (auth.uid(), p_question);
  return true;
end;
$$;

create or replace function public.my_bookmarks()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'subject', x.subject, 'text', x.question_text, 'seen', x.seen,
           'correct_option_id', case when x.seen then x.correct_option_id end,
           'explanation', case when x.seen then x.explanation end,
           'options', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'label', o.option_label, 'text', o.option_text)
                                                 order by o.option_label), '[]'::jsonb)
                       from public.question_options o where o.question_id = x.id))
           order by x.created_at desc), '[]'::jsonb)
  from (
    select q.id, s.name as subject, q.question_text, b.created_at, qa.correct_option_id, qa.explanation,
           exists (select 1 from public.exam_answers ea
                   join public.exam_attempts a on a.id = ea.attempt_id
                   where ea.question_id = q.id and a.student_id = auth.uid() and a.status = 'submitted') as seen
    from public.bookmarks b
    join public.questions q on q.id = b.question_id
    join public.subjects s on s.id = q.subject_id
    left join public.question_answers qa on qa.question_id = q.id
    where b.student_id = auth.uid()
    order by b.created_at desc limit 100) x;
$$;

-- tests and results now tell the app which questions are saved
do $$
declare d text;
begin
  d := pg_get_functiondef('public.get_exam(bigint)'::regprocedure);
  if d not like '%bookmarked%' then
    d := replace(d, '''selected_option_id'', ea.selected_option_id,',
      '''selected_option_id'', ea.selected_option_id, ''bookmarked'', exists (select 1 from public.bookmarks bk where bk.question_id = q.id and bk.student_id = auth.uid()),');
    execute d;
  end if;
  d := pg_get_functiondef('public.get_exam_result(bigint)'::regprocedure);
  if d not like '%bookmarked%' then
    d := replace(d, '''explanation'', qa.explanation,',
      '''explanation'', qa.explanation, ''bookmarked'', exists (select 1 from public.bookmarks bk where bk.question_id = q.id and bk.student_id = auth.uid()),');
    execute d;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 6. CSV / paste import now understands an optional "topic" column
-- ---------------------------------------------------------------------
create or replace function public.import_questions(p_subject_id bigint, p_rows jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare r jsonb; v_q bigint; v_opt bigint; v_correct bigint; v_topic bigint; lbl text; n int := 0;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    if coalesce(r->>'question', '') = '' then raise exception 'Row %: question text is empty', n; end if;
    v_topic := null;
    if coalesce(r->>'topic', '') <> '' then
      select id into v_topic from public.topics
       where subject_id = p_subject_id and lower(name) = lower(trim(r->>'topic')) limit 1;
      if v_topic is null then
        raise exception 'Row %: the topic "%" was not found in this subject', n, r->>'topic';
      end if;
    end if;
    insert into public.questions (subject_id, topic_id, question_text, difficulty, question_year, is_published)
    values (p_subject_id, v_topic, r->>'question',
            coalesce(nullif(r->>'difficulty', ''), 'medium'), nullif(r->>'year', '')::int, true)
    returning id into v_q;
    v_correct := null;
    foreach lbl in array array['A','B','C','D'] loop
      if coalesce(r->>lower(lbl), '') <> '' then
        insert into public.question_options (question_id, option_label, option_text)
        values (v_q, lbl, r->>lower(lbl)) returning id into v_opt;
        if upper(coalesce(r->>'correct', '')) = lbl then v_correct := v_opt; end if;
      end if;
    end loop;
    if v_correct is null then
      raise exception 'Row %: "correct" must be A, B, C or D and that option must exist', n;
    end if;
    insert into public.question_answers (question_id, correct_option_id, explanation)
    values (v_q, v_correct, nullif(r->>'explanation', ''));
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Permissions
-- ---------------------------------------------------------------------
revoke execute on function public._week_xp(uuid)  from public, anon, authenticated;
revoke execute on function public._week_start()   from public, anon, authenticated;
revoke execute on function public._short_name(text) from public, anon, authenticated;
revoke execute on function public.start_custom(bigint, int, bigint[], int, int, text) from public, anon;
revoke execute on function public.question_years(bigint) from public, anon;
revoke execute on function public.my_weak_topics()       from public, anon;
revoke execute on function public.start_daily()          from public, anon;
revoke execute on function public.daily_status()         from public, anon;
revoke execute on function public.leaderboard()          from public, anon;
revoke execute on function public.toggle_bookmark(bigint) from public, anon;
revoke execute on function public.my_bookmarks()         from public, anon;
revoke execute on function public.import_questions(bigint, jsonb) from public, anon;
grant execute on function public.start_custom(bigint, int, bigint[], int, int, text) to authenticated;
grant execute on function public.question_years(bigint) to authenticated;
grant execute on function public.my_weak_topics()       to authenticated;
grant execute on function public.start_daily()          to authenticated;
grant execute on function public.daily_status()         to authenticated;
grant execute on function public.leaderboard()          to authenticated;
grant execute on function public.toggle_bookmark(bigint) to authenticated;
grant execute on function public.my_bookmarks()         to authenticated;
grant execute on function public.import_questions(bigint, jsonb) to authenticated;
