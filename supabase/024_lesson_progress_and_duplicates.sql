-- =====================================================================
-- Qorevia JAMB Prep - Migration 024
--   1. lesson_plans: remembers the outline and how far the AI got, so a lesson
--      written in batches can be CONTINUED later from where it stopped.
--   2. Duplicate questions are now blocked in the database: a question whose text
--      matches (ignoring capitals, spaces and punctuation) one already in the same
--      subject is skipped when saving, and the Studio tells you how many were skipped.
-- Run AFTER 020. Safe to re-run.
-- =====================================================================
create table if not exists public.lesson_plans (
  lesson_id    bigint primary key references public.lessons(id) on delete cascade,
  plan         jsonb  not null,
  next_section int    not null default 0,
  quiz_done    boolean not null default false,
  updated_at   timestamptz not null default now()
);
alter table public.lesson_plans enable row level security;
drop policy if exists "Staff manage lesson plans" on public.lesson_plans;
create policy "Staff manage lesson plans" on public.lesson_plans for all
  using (public.is_academy_staff()) with check (public.is_academy_staff());
grant select, insert, update, delete on public.lesson_plans to authenticated;

-- normalised text used to spot duplicates
create or replace function public.q_norm(t text)
returns text language sql immutable as $$
  select btrim(regexp_replace(lower(coalesce(t, '')), '[^a-z0-9]+', ' ', 'g'));
$$;
create index if not exists questions_norm_idx on public.questions (subject_id, public.q_norm(question_text));

create or replace function public.import_questions(p_subject_id bigint, p_rows jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare r jsonb; v_q bigint; v_opt bigint; v_correct bigint; v_topic bigint; lbl text; n int := 0; saved int := 0;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    if coalesce(r->>'question', '') = '' then raise exception 'Row %: question text is empty', n; end if;
    -- skip a question that is already in this subject
    if exists (select 1 from public.questions q
                where q.subject_id = p_subject_id and public.q_norm(q.question_text) = public.q_norm(r->>'question')) then
      continue;
    end if;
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
            coalesce(nullif(r->>'difficulty', ''), 'medium'), nullif(r->>'year', '')::int,
            coalesce((r->>'published')::boolean, true))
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
    saved := saved + 1;
  end loop;
  return saved;      -- the number actually saved; the rest were duplicates
end;
$$;
revoke execute on function public.import_questions(bigint, jsonb) from public, anon;
grant  execute on function public.import_questions(bigint, jsonb) to authenticated;
