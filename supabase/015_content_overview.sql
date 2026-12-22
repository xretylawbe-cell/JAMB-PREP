-- =====================================================================
-- JAMB Prep Academy - Migration 015: counts for the organised Content area
-- Run AFTER 014. Safe to re-run.
-- =====================================================================
create or replace function public.content_overview()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name, 'slug', s.slug, 'icon', s.icon, 'description', s.description,
      'is_published', s.is_published, 'sort_order', s.sort_order,
      'topics',    (select count(*) from public.topics t where t.subject_id = s.id),
      'lessons',   (select count(*) from public.lessons l join public.topics t on t.id = l.topic_id where t.subject_id = s.id),
      'questions', (select count(*) from public.questions q where q.subject_id = s.id),
      'hidden',    (select count(*) from public.questions q where q.subject_id = s.id and not q.is_published)
    ) order by s.sort_order, s.name), '[]'::jsonb)
    from public.subjects s);
end;
$$;

create or replace function public.subject_overview(p_subject bigint)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  return jsonb_build_object(
    'topics', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'sort_order', t.sort_order,
        'is_published', t.is_published,
        'lessons',   (select count(*) from public.lessons l where l.topic_id = t.id),
        'questions', (select count(*) from public.questions q where q.topic_id = t.id),
        'hidden',    (select count(*) from public.questions q where q.topic_id = t.id and not q.is_published)
      ) order by t.sort_order, t.name), '[]'::jsonb)
      from public.topics t where t.subject_id = p_subject),
    'no_topic', jsonb_build_object(
        'questions', (select count(*) from public.questions q where q.subject_id = p_subject and q.topic_id is null),
        'hidden',    (select count(*) from public.questions q where q.subject_id = p_subject and q.topic_id is null and not q.is_published)));
end;
$$;

revoke execute on function public.content_overview()          from public, anon;
revoke execute on function public.subject_overview(bigint)     from public, anon;
grant  execute on function public.content_overview()          to authenticated;
grant  execute on function public.subject_overview(bigint)     to authenticated;
