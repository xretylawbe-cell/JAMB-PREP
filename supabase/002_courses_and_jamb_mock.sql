-- =====================================================================
-- JAMB Prep Academy - Migration 002
-- Courses + subject access control + JAMB mock + timed single-subject
-- Run AFTER 001_cbt.sql. Safe to re-run.
--
-- NOTE: after this runs, students only see subjects in the course they
-- enrolled in. Until the new index.html (course picker) is deployed,
-- non-staff accounts will see an empty app. Staff accounts see everything.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Courses
-- ---------------------------------------------------------------------
create table if not exists public.courses (
  id bigint generated always as identity primary key,
  name text not null,
  slug text not null unique,
  description text,
  monthly_price integer not null default 0,          -- in Naira
  sort_order integer not null default 0,
  is_published boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.course_subjects (
  course_id bigint not null references public.courses(id) on delete cascade,
  subject_id bigint not null references public.subjects(id) on delete cascade,
  primary key (course_id, subject_id)
);

-- access_until = when the student's paid / free-day access ends.
-- NULL or in the past = enrolled but locked (needs payment).
create table if not exists public.student_courses (
  id bigint generated always as identity primary key,
  student_id uuid not null references auth.users(id) on delete cascade,
  course_id bigint not null references public.courses(id),
  access_until timestamptz,
  created_at timestamptz not null default now(),
  unique (student_id, course_id)
);

alter table public.courses         enable row level security;
alter table public.course_subjects enable row level security;
alter table public.student_courses enable row level security;

drop policy if exists "Read published courses"   on public.courses;
drop policy if exists "Staff manage courses"     on public.courses;
drop policy if exists "Read course subjects"     on public.course_subjects;
drop policy if exists "Staff manage course subjects" on public.course_subjects;
drop policy if exists "Read own course enrollments"  on public.student_courses;
drop policy if exists "Staff manage course enrollments" on public.student_courses;

create policy "Read published courses" on public.courses
  for select to authenticated
  using (is_published or public.is_academy_staff());
create policy "Staff manage courses" on public.courses
  for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

create policy "Read course subjects" on public.course_subjects
  for select to authenticated using (true);
create policy "Staff manage course subjects" on public.course_subjects
  for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

-- students can READ their enrollments; they cannot insert/update directly
create policy "Read own course enrollments" on public.student_courses
  for select to authenticated
  using (student_id = auth.uid() or public.is_academy_staff());
create policy "Staff manage course enrollments" on public.student_courses
  for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

-- ---------------------------------------------------------------------
-- 2. Access helper functions
-- ---------------------------------------------------------------------
-- enrolled in a course that contains this subject (paid or not)
create or replace function public.is_enrolled_subject(p_subject_id bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_academy_staff() or exists (
    select 1
    from public.student_courses sc
    join public.course_subjects cs on cs.course_id = sc.course_id
    where sc.student_id = auth.uid() and cs.subject_id = p_subject_id
  );
$$;

-- enrolled AND subscription / free days still running
create or replace function public.has_subject_access(p_subject_id bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_academy_staff() or exists (
    select 1
    from public.student_courses sc
    join public.course_subjects cs on cs.course_id = sc.course_id
    where sc.student_id = auth.uid()
      and cs.subject_id = p_subject_id
      and sc.access_until > now()
  );
$$;

create or replace function public.has_topic_access(p_topic_id bigint)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_subject_access(
    (select t.subject_id from public.topics t where t.id = p_topic_id));
$$;

-- any active course at all (used for classes not tied to one subject)
create or replace function public.has_any_access()
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_academy_staff() or exists (
    select 1 from public.student_courses sc
    where sc.student_id = auth.uid() and sc.access_until > now());
$$;

-- ---------------------------------------------------------------------
-- 3. Re-gate content tables
--    subjects/topics: visible if enrolled (so they can see what they get)
--    lessons/classes: need ACTIVE access
--    questions/options: students never read directly (exam functions only)
-- ---------------------------------------------------------------------
drop policy if exists "Read published subjects" on public.subjects;
create policy "Read published subjects" on public.subjects
  for select to authenticated
  using ((is_published and public.is_enrolled_subject(id)) or public.is_academy_staff());

drop policy if exists "Read published topics" on public.topics;
create policy "Read published topics" on public.topics
  for select to authenticated
  using ((is_published and public.is_enrolled_subject(subject_id)) or public.is_academy_staff());

drop policy if exists "Read published lessons" on public.lessons;
create policy "Read published lessons" on public.lessons
  for select to authenticated
  using ((is_published and public.has_topic_access(topic_id)) or public.is_academy_staff());

drop policy if exists "Read published classes" on public.class_sessions;
create policy "Read published classes" on public.class_sessions
  for select to authenticated
  using (
    (is_published and (
        (subject_id is not null and public.has_subject_access(subject_id))
        or (subject_id is null and public.has_any_access())))
    or public.is_academy_staff()
  );

-- students read questions only through start_exam / get_exam / get_exam_result.
-- This also closes the leak where questions.explanation was readable.
drop policy if exists "Read published questions" on public.questions;
drop policy if exists "Read options for published questions" on public.question_options;

-- ---------------------------------------------------------------------
-- 4. Choosing a course + manual access grants
-- ---------------------------------------------------------------------
-- A student picks ONE course at registration. Extra courses are added
-- later by payment (migration 003) or by staff.
create or replace function public.enroll_course(p_course_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'Please sign in first';
  end if;
  if exists (select 1 from public.student_courses where student_id = auth.uid()) then
    raise exception 'You have already chosen a course. Extra courses are added through payment.';
  end if;
  if not exists (select 1 from public.courses where id = p_course_id and is_published) then
    raise exception 'Course not available';
  end if;
  insert into public.student_courses (student_id, course_id) values (auth.uid(), p_course_id);
end;
$$;

-- Staff (or SQL editor) can add days of access. Extends from now, or from
-- the current end date if still active. Creates the enrollment if needed.
create or replace function public.admin_grant_days(
  p_student uuid, p_course bigint, p_days int)
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v_until timestamptz;
begin
  if auth.uid() is not null and not public.is_academy_staff() then
    raise exception 'Staff only';
  end if;
  insert into public.student_courses (student_id, course_id, access_until)
  values (p_student, p_course, now() + make_interval(days => p_days))
  on conflict (student_id, course_id) do update
    set access_until = greatest(coalesce(public.student_courses.access_until, now()), now())
                       + make_interval(days => p_days)
  returning access_until into v_until;
  return v_until;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. get_exam: now includes mode + subject per question
-- ---------------------------------------------------------------------
create or replace function public.get_exam(p_attempt bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  att public.exam_attempts%rowtype;
begin
  select * into att from public.exam_attempts
  where id = p_attempt and student_id = auth.uid();
  if not found then raise exception 'Attempt not found'; end if;
  if att.status <> 'in_progress' then
    raise exception 'This exam has already been submitted';
  end if;

  return jsonb_build_object(
    'attempt_id', att.id,
    'mode', att.mode,
    'title', att.exam_title,
    'duration_seconds', att.duration_seconds,
    'seconds_left', greatest(0, floor(extract(epoch from
        (att.started_at + make_interval(secs => att.duration_seconds) - now())))::int),
    'questions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id,
        'subject_id', q.subject_id,
        'subject', s.name,
        'text', q.question_text,
        'year', q.question_year,
        'selected_option_id', ea.selected_option_id,
        'options', (
          select coalesce(jsonb_agg(jsonb_build_object(
                   'id', o.id, 'label', o.option_label, 'text', o.option_text
                 ) order by o.option_label), '[]'::jsonb)
          from public.question_options o where o.question_id = q.id)
      ) order by ea.id), '[]'::jsonb)
      from public.exam_answers ea
      join public.questions q on q.id = ea.question_id
      join public.subjects s on s.id = q.subject_id
      where ea.attempt_id = att.id)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Single-subject timed practice (now access-checked)
-- ---------------------------------------------------------------------
create or replace function public.start_exam(
  p_subject_id bigint, p_count int default 40, p_minutes int default 30)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_title text;
  v_attempt bigint;
  v_total int;
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;

  select name into v_title from public.subjects
  where id = p_subject_id and is_published;
  if v_title is null then raise exception 'Subject not available'; end if;

  if not public.has_subject_access(p_subject_id) then
    raise exception 'Your subscription for this subject is not active';
  end if;

  p_count   := least(greatest(coalesce(p_count, 40), 1), 60);
  p_minutes := least(greatest(coalesce(p_minutes, 30), 1), 120);

  insert into public.exam_attempts
    (student_id, exam_title, total_questions, score, started_at,
     mode, subject_id, duration_seconds, status)
  values
    (v_uid, v_title || ' practice', 0, 0, now(),
     'practice', p_subject_id, p_minutes * 60, 'in_progress')
  returning id into v_attempt;

  insert into public.exam_answers (attempt_id, question_id)
  select v_attempt, q.id
  from public.questions q
  join public.question_answers qa on qa.question_id = q.id
  where q.subject_id = p_subject_id and q.is_published
  order by random()
  limit p_count;

  get diagnostics v_total = row_count;
  if v_total = 0 then
    raise exception 'No questions are available for this subject yet';
  end if;

  update public.exam_attempts set total_questions = v_total where id = v_attempt;
  return public.get_exam(v_attempt);
end;
$$;

-- ---------------------------------------------------------------------
-- 7. JAMB mock: Use of English (60) + 3 subjects (40 each), 2 hours
--    Needs a subject whose slug is 'use-of-english'.
--    If a subject has fewer questions than required, it uses what exists
--    (so you can test with a small bank) but needs at least 1.
-- ---------------------------------------------------------------------
create or replace function public.start_jamb_exam(p_subject_ids bigint[])
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_eng bigint;
  v_ids bigint[];
  sid bigint;
  v_attempt bigint;
  v_n int;
  v_total int := 0;
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;

  select id into v_eng from public.subjects where slug = 'use-of-english';
  if v_eng is null then
    raise exception 'Use of English subject (slug: use-of-english) has not been created yet';
  end if;

  -- English always first, then the other chosen subjects (duplicates removed)
  select array[v_eng] || coalesce(array_agg(distinct x) filter (where x <> v_eng), '{}')
    into v_ids
    from unnest(coalesce(p_subject_ids, '{}')) as x;

  if array_length(v_ids, 1) <> 4 then
    raise exception 'Choose Use of English plus exactly 3 other subjects';
  end if;

  foreach sid in array v_ids loop
    if not exists (select 1 from public.subjects where id = sid and is_published) then
      raise exception 'A selected subject is not available';
    end if;
    if not public.has_subject_access(sid) then
      raise exception 'Your subscription does not cover one of the selected subjects';
    end if;
  end loop;

  insert into public.exam_attempts
    (student_id, exam_title, total_questions, score, started_at,
     mode, subject_id, duration_seconds, status)
  values
    (v_uid, 'JAMB Mock UTME', 0, 0, now(), 'jamb', null, 7200, 'in_progress')
  returning id into v_attempt;

  foreach sid in array v_ids loop
    insert into public.exam_answers (attempt_id, question_id)
    select v_attempt, q.id
    from public.questions q
    join public.question_answers qa on qa.question_id = q.id
    where q.subject_id = sid and q.is_published
    order by random()
    limit (case when sid = v_eng then 60 else 40 end);

    get diagnostics v_n = row_count;
    if v_n = 0 then
      raise exception 'No questions are available yet for %',
        (select name from public.subjects where id = sid);
    end if;
    v_total := v_total + v_n;
  end loop;

  update public.exam_attempts set total_questions = v_total where id = v_attempt;
  return public.get_exam(v_attempt);
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Results: per-subject breakdown. JAMB mode = each subject scaled to
--    100, total out of 400. Practice mode = raw correct / total.
-- ---------------------------------------------------------------------
create or replace function public.get_exam_result(p_attempt bigint)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  att public.exam_attempts%rowtype;
  v_max int;
begin
  select * into att from public.exam_attempts
  where id = p_attempt and student_id = auth.uid();
  if not found then raise exception 'Attempt not found'; end if;
  if att.status <> 'submitted' then
    raise exception 'Submit the exam to see results';
  end if;

  if att.mode = 'jamb' then
    select 100 * count(distinct q.subject_id) into v_max
    from public.exam_answers ea join public.questions q on q.id = ea.question_id
    where ea.attempt_id = att.id;
  else
    v_max := att.total_questions;
  end if;

  return jsonb_build_object(
    'attempt_id', att.id,
    'mode', att.mode,
    'title', att.exam_title,
    'score', att.score,
    'max_score', v_max,
    'total', att.total_questions,
    'by_subject', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'subject', x.name,
        'correct', x.correct,
        'total', x.total,
        'score', round(100.0 * x.correct / x.total)::int
      ) order by x.first_id), '[]'::jsonb)
      from (
        select s.name,
               count(*) filter (where ea.is_correct) as correct,
               count(*) as total,
               min(ea.id) as first_id
        from public.exam_answers ea
        join public.questions q on q.id = ea.question_id
        join public.subjects s on s.id = q.subject_id
        where ea.attempt_id = att.id
        group by s.name
      ) x),
    'review', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id,
        'subject', s.name,
        'text', q.question_text,
        'selected_option_id', ea.selected_option_id,
        'correct_option_id', qa.correct_option_id,
        'is_correct', coalesce(ea.is_correct, false),
        'explanation', qa.explanation,
        'options', (
          select coalesce(jsonb_agg(jsonb_build_object(
                   'id', o.id, 'label', o.option_label, 'text', o.option_text
                 ) order by o.option_label), '[]'::jsonb)
          from public.question_options o where o.question_id = q.id)
      ) order by ea.id), '[]'::jsonb)
      from public.exam_answers ea
      join public.questions q on q.id = ea.question_id
      join public.subjects s on s.id = q.subject_id
      left join public.question_answers qa on qa.question_id = q.id
      where ea.attempt_id = att.id)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 9. submit_exam: mode-aware scoring
-- ---------------------------------------------------------------------
create or replace function public.submit_exam(
  p_attempt bigint, p_answers jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  att public.exam_attempts%rowtype;
  v_score int;
  v_total int;
begin
  select * into att from public.exam_attempts
  where id = p_attempt and student_id = auth.uid()
  for update;
  if not found then raise exception 'Attempt not found'; end if;

  if att.status = 'submitted' then
    return public.get_exam_result(p_attempt);
  end if;

  -- final answers accepted only within the time limit (30s grace)
  if p_answers is not null
     and now() <= att.started_at + make_interval(secs => att.duration_seconds + 30) then
    update public.exam_answers ea
       set selected_option_id = o.id
      from public.question_options o
     where ea.attempt_id = p_attempt
       and jsonb_exists(p_answers, ea.question_id::text)
       and o.id = (p_answers ->> ea.question_id::text)::bigint
       and o.question_id = ea.question_id;
  end if;

  update public.exam_answers ea
     set is_correct = (ea.selected_option_id is not null
                       and ea.selected_option_id = qa.correct_option_id)
    from public.question_answers qa
   where ea.attempt_id = p_attempt and qa.question_id = ea.question_id;

  select count(*) into v_total from public.exam_answers where attempt_id = p_attempt;

  if att.mode = 'jamb' then
    select coalesce(sum(round(100.0 * s.correct / s.total)), 0)::int into v_score
    from (
      select q.subject_id,
             count(*) filter (where ea.is_correct) as correct,
             count(*) as total
      from public.exam_answers ea
      join public.questions q on q.id = ea.question_id
      where ea.attempt_id = p_attempt
      group by q.subject_id
    ) s;
  else
    select count(*) filter (where is_correct) into v_score
    from public.exam_answers where attempt_id = p_attempt;
  end if;

  update public.exam_attempts
     set score = v_score, total_questions = v_total,
         submitted_at = now(), status = 'submitted'
   where id = p_attempt;

  return public.get_exam_result(p_attempt);
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Function permissions
-- ---------------------------------------------------------------------
revoke execute on function public.enroll_course(bigint)                from public, anon;
revoke execute on function public.admin_grant_days(uuid, bigint, int)  from public, anon;
revoke execute on function public.start_jamb_exam(bigint[])            from public, anon;
revoke execute on function public.start_exam(bigint, int, int)         from public, anon;
revoke execute on function public.get_exam(bigint)                     from public, anon;
revoke execute on function public.get_exam_result(bigint)              from public, anon;
revoke execute on function public.submit_exam(bigint, jsonb)           from public, anon;

grant execute on function public.enroll_course(bigint)                 to authenticated;
grant execute on function public.admin_grant_days(uuid, bigint, int)   to authenticated;
grant execute on function public.start_jamb_exam(bigint[])             to authenticated;
grant execute on function public.start_exam(bigint, int, int)          to authenticated;
grant execute on function public.get_exam(bigint)                      to authenticated;
grant execute on function public.get_exam_result(bigint)               to authenticated;
grant execute on function public.submit_exam(bigint, jsonb)            to authenticated;

-- ---------------------------------------------------------------------
-- 11. Starter courses (edit names/prices to taste, then assign subjects
--     in the admin page or with the example below)
-- ---------------------------------------------------------------------
insert into public.courses (name, slug, description, monthly_price, sort_order) values
  ('Science',    'science',    'English + Mathematics, Physics, Chemistry, Biology', 0, 1),
  ('Arts',       'arts',       'English + Literature, Government, CRS/IRS, History', 0, 2),
  ('Commercial', 'commercial', 'English + Mathematics, Economics, Accounting, Commerce', 0, 3)
on conflict (slug) do nothing;

-- Example: put every subject into every course for testing
-- insert into public.course_subjects (course_id, subject_id)
-- select c.id, s.id from public.courses c cross join public.subjects s
-- on conflict do nothing;

-- Example: give a student 30 days on course 1 (run in SQL editor)
-- select public.admin_grant_days('<student-uuid>'::uuid, 1, 30);
