-- =====================================================================
-- JAMB Prep Academy - Migration 001: secure CBT engine
-- Run once in Supabase > SQL Editor. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Schema additions
-- ---------------------------------------------------------------------
alter table public.exam_attempts
  add column if not exists mode text not null default 'practice',
  add column if not exists subject_id bigint references public.subjects(id),
  add column if not exists duration_seconds integer not null default 0,
  add column if not exists status text not null default 'in_progress';

alter table public.exam_attempts
  drop constraint if exists exam_attempts_status_check;
alter table public.exam_attempts
  add constraint exam_attempts_status_check
  check (status in ('in_progress', 'submitted'));

-- attempts that were already submitted before this migration
update public.exam_attempts set status = 'submitted' where submitted_at is not null;

-- one row per question per attempt
create unique index if not exists exam_answers_attempt_question_uidx
  on public.exam_answers (attempt_id, question_id);

-- ---------------------------------------------------------------------
-- 2. SECURITY: students must not write scores or answers directly
--    (all writes now go through the functions below)
-- ---------------------------------------------------------------------
drop policy if exists "Students create own exam attempts" on public.exam_attempts;
drop policy if exists "Students update own exam attempts" on public.exam_attempts;
drop policy if exists "Students submit own exam answers"  on public.exam_answers;

-- ---------------------------------------------------------------------
-- 3. Create a profile automatically when someone signs up
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email, phone, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    new.email,
    coalesce(new.raw_user_meta_data->>'phone', ''),
    'student'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 4. get_exam: returns an in-progress exam (no answers included).
--    Also used to resume if the student closes the app mid-exam.
-- ---------------------------------------------------------------------
create or replace function public.get_exam(p_attempt bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  att public.exam_attempts%rowtype;
begin
  select * into att
  from public.exam_attempts
  where id = p_attempt and student_id = auth.uid();

  if not found then
    raise exception 'Attempt not found';
  end if;
  if att.status <> 'in_progress' then
    raise exception 'This exam has already been submitted';
  end if;

  return jsonb_build_object(
    'attempt_id', att.id,
    'title', att.exam_title,
    'duration_seconds', att.duration_seconds,
    'seconds_left', greatest(0, floor(extract(epoch from
        (att.started_at + make_interval(secs => att.duration_seconds) - now())))::int),
    'questions', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id,
        'text', q.question_text,
        'year', q.question_year,
        'selected_option_id', ea.selected_option_id,
        'options', (
          select coalesce(jsonb_agg(jsonb_build_object(
                   'id', o.id, 'label', o.option_label, 'text', o.option_text
                 ) order by o.option_label), '[]'::jsonb)
          from public.question_options o
          where o.question_id = q.id
        )
      ) order by ea.id), '[]'::jsonb)
      from public.exam_answers ea
      join public.questions q on q.id = ea.question_id
      where ea.attempt_id = att.id
    )
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 5. start_exam: picks random published questions that have an answer key
-- ---------------------------------------------------------------------
create or replace function public.start_exam(
  p_subject_id bigint,
  p_count int default 40,
  p_minutes int default 30
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_title text;
  v_attempt bigint;
  v_total int;
begin
  if v_uid is null then
    raise exception 'Please sign in first';
  end if;

  p_count   := least(greatest(coalesce(p_count, 40), 1), 60);
  p_minutes := least(greatest(coalesce(p_minutes, 30), 1), 120);

  select name into v_title
  from public.subjects
  where id = p_subject_id and is_published;

  if v_title is null then
    raise exception 'Subject not available';
  end if;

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
-- 6. save_answer: stores a selection as the student goes (for resume)
-- ---------------------------------------------------------------------
create or replace function public.save_answer(
  p_attempt bigint,
  p_question bigint,
  p_option bigint
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.exam_answers ea
     set selected_option_id = p_option
    from public.exam_attempts a
   where ea.attempt_id = a.id
     and a.id = p_attempt
     and a.student_id = auth.uid()
     and a.status = 'in_progress'
     and now() <= a.started_at + make_interval(secs => a.duration_seconds + 30)
     and ea.question_id = p_question
     and (p_option is null or exists (
           select 1 from public.question_options o
           where o.id = p_option and o.question_id = p_question));
end;
$$;

-- ---------------------------------------------------------------------
-- 7. get_exam_result: review with correct answers + explanations
--    (only after the exam is submitted)
-- ---------------------------------------------------------------------
create or replace function public.get_exam_result(p_attempt bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  att public.exam_attempts%rowtype;
begin
  select * into att
  from public.exam_attempts
  where id = p_attempt and student_id = auth.uid();

  if not found then
    raise exception 'Attempt not found';
  end if;
  if att.status <> 'submitted' then
    raise exception 'Submit the exam to see results';
  end if;

  return jsonb_build_object(
    'attempt_id', att.id,
    'title', att.exam_title,
    'score', att.score,
    'total', att.total_questions,
    'review', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', q.id,
        'text', q.question_text,
        'selected_option_id', ea.selected_option_id,
        'correct_option_id', qa.correct_option_id,
        'is_correct', coalesce(ea.is_correct, false),
        'explanation', qa.explanation,
        'options', (
          select coalesce(jsonb_agg(jsonb_build_object(
                   'id', o.id, 'label', o.option_label, 'text', o.option_text
                 ) order by o.option_label), '[]'::jsonb)
          from public.question_options o
          where o.question_id = q.id
        )
      ) order by ea.id), '[]'::jsonb)
      from public.exam_answers ea
      join public.questions q on q.id = ea.question_id
      left join public.question_answers qa on qa.question_id = q.id
      where ea.attempt_id = att.id
    )
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 8. submit_exam: marks on the server. Score cannot be tampered with.
--    p_answers format: {"<question_id>": <option_id>, ...}
-- ---------------------------------------------------------------------
create or replace function public.submit_exam(
  p_attempt bigint,
  p_answers jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  att public.exam_attempts%rowtype;
  v_score int;
  v_total int;
begin
  select * into att
  from public.exam_attempts
  where id = p_attempt and student_id = auth.uid()
  for update;

  if not found then
    raise exception 'Attempt not found';
  end if;

  if att.status = 'submitted' then
    return public.get_exam_result(p_attempt);
  end if;

  -- accept final answers only if still within the time limit (30s grace)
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
   where ea.attempt_id = p_attempt
     and qa.question_id = ea.question_id;

  select count(*) filter (where is_correct), count(*)
    into v_score, v_total
    from public.exam_answers
   where attempt_id = p_attempt;

  update public.exam_attempts
     set score = v_score,
         total_questions = v_total,
         submitted_at = now(),
         status = 'submitted'
   where id = p_attempt;

  return public.get_exam_result(p_attempt);
end;
$$;

-- ---------------------------------------------------------------------
-- 9. import_questions: staff bulk import (runs with the caller's RLS)
--    Row format: {question, a, b, c, d, correct, explanation, year, difficulty}
--    The whole batch rolls back if any row is invalid.
-- ---------------------------------------------------------------------
create or replace function public.import_questions(p_subject_id bigint, p_rows jsonb)
returns int
language plpgsql
security invoker
set search_path = public
as $$
declare
  r jsonb;
  v_q bigint;
  v_opt bigint;
  v_correct bigint;
  lbl text;
  n int := 0;
begin
  if not public.is_academy_staff() then
    raise exception 'Staff only';
  end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;

    if coalesce(r->>'question', '') = '' then
      raise exception 'Row %: question text is empty', n;
    end if;

    insert into public.questions
      (subject_id, question_text, difficulty, question_year, is_published)
    values
      (p_subject_id, r->>'question',
       coalesce(nullif(r->>'difficulty', ''), 'medium'),
       nullif(r->>'year', '')::int, true)
    returning id into v_q;

    v_correct := null;
    foreach lbl in array array['A','B','C','D'] loop
      if coalesce(r->>lower(lbl), '') <> '' then
        insert into public.question_options (question_id, option_label, option_text)
        values (v_q, lbl, r->>lower(lbl))
        returning id into v_opt;
        if upper(coalesce(r->>'correct', '')) = lbl then
          v_correct := v_opt;
        end if;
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
-- 10. Lock function access: signed-in users only (not anon)
-- ---------------------------------------------------------------------
revoke execute on function public.get_exam(bigint)                    from public, anon;
revoke execute on function public.start_exam(bigint, int, int)        from public, anon;
revoke execute on function public.save_answer(bigint, bigint, bigint) from public, anon;
revoke execute on function public.get_exam_result(bigint)             from public, anon;
revoke execute on function public.submit_exam(bigint, jsonb)          from public, anon;
revoke execute on function public.import_questions(bigint, jsonb)     from public, anon;

grant execute on function public.get_exam(bigint)                    to authenticated;
grant execute on function public.start_exam(bigint, int, int)        to authenticated;
grant execute on function public.save_answer(bigint, bigint, bigint) to authenticated;
grant execute on function public.get_exam_result(bigint)             to authenticated;
grant execute on function public.submit_exam(bigint, jsonb)          to authenticated;
grant execute on function public.import_questions(bigint, jsonb)     to authenticated;

-- =====================================================================
-- CHECKS - run these separately and paste me the results
-- =====================================================================
-- (a) Is is_academy_staff() safe? Expect: security definer = true,
--     and the body should only read profiles.role for auth.uid().
-- select prosecdef, proconfig, pg_get_functiondef(oid)
-- from pg_proc where proname = 'is_academy_staff';
--
-- (b) Is questions.explanation empty? (should be 0 if unused)
-- select count(*) from public.questions where explanation is not null and explanation <> '';
