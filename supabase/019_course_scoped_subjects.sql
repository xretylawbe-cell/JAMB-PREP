-- =====================================================================
-- Qorevia JAMB Prep - Migration 019: students only see THEIR course's subjects
--   * subjects.visible_to_all : tick it for a subject every student may see
--     (Use of English is ticked for you; everything else is course-only)
--   * can_see_subject(): staff, or subject is visible to all, or it is in a course
--     the student registered for
--   * RESTRICTIVE policies on subjects, topics, lessons and questions, so even a
--     hand-made request cannot read another course's subjects
--   * my_subject_ids(): used by the student app to list their subjects
-- Run AFTER 018. Safe to re-run.
-- =====================================================================
alter table public.subjects add column if not exists visible_to_all boolean not null default false;
update public.subjects set visible_to_all = true
 where slug = 'use-of-english' or lower(name) in ('use of english', 'english language', 'english');

create or replace function public.can_see_subject(p_subject bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_academy_staff()
      or exists (select 1 from public.subjects s where s.id = p_subject and s.visible_to_all)
      or exists (select 1 from public.student_courses sc
                   join public.course_subjects cs on cs.course_id = sc.course_id
                  where sc.student_id = auth.uid() and cs.subject_id = p_subject);
$$;

create or replace function public.my_subject_ids()
returns setof bigint language sql stable security definer set search_path = public as $$
  select s.id from public.subjects s where public.can_see_subject(s.id);
$$;

drop policy if exists "Course scope: subjects" on public.subjects;
create policy "Course scope: subjects" on public.subjects as restrictive for select
  using (public.can_see_subject(id));
drop policy if exists "Course scope: topics" on public.topics;
create policy "Course scope: topics" on public.topics as restrictive for select
  using (public.can_see_subject(subject_id));
drop policy if exists "Course scope: lessons" on public.lessons;
create policy "Course scope: lessons" on public.lessons as restrictive for select
  using (exists (select 1 from public.topics t where t.id = topic_id and public.can_see_subject(t.subject_id)));
drop policy if exists "Course scope: questions" on public.questions;
create policy "Course scope: questions" on public.questions as restrictive for select
  using (public.can_see_subject(subject_id));

-- the Content screen needs the new flag
create or replace function public.content_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name, 'slug', s.slug, 'icon', s.icon, 'description', s.description,
      'is_published', s.is_published, 'sort_order', s.sort_order, 'visible_to_all', s.visible_to_all,
      'topics',    (select count(*) from public.topics t where t.subject_id = s.id),
      'lessons',   (select count(*) from public.lessons l join public.topics t on t.id = l.topic_id where t.subject_id = s.id),
      'questions', (select count(*) from public.questions q where q.subject_id = s.id),
      'hidden',    (select count(*) from public.questions q where q.subject_id = s.id and not q.is_published)
    ) order by s.sort_order, s.name), '[]'::jsonb)
    from public.subjects s);
end;
$$;
grant execute on function public.can_see_subject(bigint) to authenticated;
grant execute on function public.my_subject_ids()        to authenticated;
grant execute on function public.content_overview()      to authenticated;
