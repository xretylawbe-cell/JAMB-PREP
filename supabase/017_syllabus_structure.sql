-- =====================================================================
-- Qorevia JAMB Prep - Migration 017: the official syllabus structure
--   * topics get an "objectives" list (what a candidate should be able to do)
--   * lessons can sit under a lesson (sub-subtopics): lessons.parent_id
--   * seed_syllabus(): loads a subject's official topics, subtopics, sub-subtopics
--     and objectives. It NEVER overwrites anything you edited, and it only adds
--     lessons as HIDDEN drafts (students see them once you write and publish them).
--   * old coarse topics from migration 014 are removed ONLY if empty (no lessons,
--     no questions). Topics that already hold questions are kept so nothing is lost;
--     rename them to the official name in Content and they merge naturally.
-- Run AFTER 016. Safe to re-run.
-- =====================================================================
alter table public.lessons add column if not exists parent_id bigint references public.lessons(id) on delete cascade;
create index if not exists lessons_parent_idx on public.lessons (parent_id);
alter table public.topics  add column if not exists objectives text;

create or replace function public.subject_overview(p_subject bigint)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  return jsonb_build_object(
    'topics', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'objectives', t.objectives,
        'sort_order', t.sort_order, 'is_published', t.is_published,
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

create or replace function public.seed_syllabus(p_slug text, p_name text, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_sub bigint; tj jsonb; sj jsonb; xj jsonb; v_topic bigint; v_les bigint; v_sub_les bigint;
        ti int := 0; si int; xi int; obj text; names text[] := '{}'; r record; kept text := '';
        v_names text[] := string_to_array(lower(p_name), '|');
begin
  -- p_name may list alternative names separated by | (the first one is used if the subject has to be created)
  select id into v_sub from public.subjects where slug = p_slug or lower(name) = any (v_names)
   order by (slug = p_slug) desc, id limit 1;
  if v_sub is null then
    begin
      insert into public.subjects (name, slug, is_published, sort_order)
      values (split_part(p_name, '|', 1), p_slug, true, (select coalesce(max(sort_order), 0) + 1 from public.subjects))
      returning id into v_sub;
      raise notice 'Created the subject "%"', split_part(p_name, '|', 1);
    exception when others then
      raise notice 'Could not create the subject "%" (%). Create it in Content, then run this file again.', split_part(p_name, '|', 1), sqlerrm;
      return;
    end;
  end if;
  for tj in select * from jsonb_array_elements(p_data) loop
    ti := ti + 1; names := names || lower(tj->>'name');
    obj := (select string_agg(x, E'\n') from jsonb_array_elements_text(tj->'objectives') x);
    select id into v_topic from public.topics where subject_id = v_sub and lower(name) = lower(tj->>'name') limit 1;
    if v_topic is null then
      insert into public.topics (subject_id, name, sort_order, is_published, objectives)
      values (v_sub, tj->>'name', ti, true, obj) returning id into v_topic;
    else
      update public.topics set objectives = coalesce(nullif(objectives, ''), obj) where id = v_topic;
    end if;
    si := 0;
    for sj in select * from jsonb_array_elements(tj->'subtopics') loop
      si := si + 1;
      select id into v_les from public.lessons
       where topic_id = v_topic and parent_id is null and lower(title) = lower(sj->>'title') limit 1;
      if v_les is null then
        insert into public.lessons (topic_id, title, lesson_type, sort_order, is_published)
        values (v_topic, sj->>'title', 'written', si, false) returning id into v_les;
      end if;
      begin
        insert into public.syllabus_items (subject_id, topic_name, topic_sort, objectives, parent_title, title, sort_order)
        select v_sub, tj->>'name', ti, obj, null, sj->>'title', si
         where not exists (select 1 from public.syllabus_items x where x.subject_id = v_sub and lower(x.topic_name) = lower(tj->>'name') and x.parent_title is null and lower(x.title) = lower(sj->>'title'));
      exception when undefined_table then null; end;
      xi := 0;
      for xj in select * from jsonb_array_elements(sj->'subs') loop
        xi := xi + 1;
        select id into v_sub_les from public.lessons
         where topic_id = v_topic and parent_id = v_les and lower(title) = lower(xj #>> '{}') limit 1;
        if v_sub_les is null then
          insert into public.lessons (topic_id, parent_id, title, lesson_type, sort_order, is_published)
          values (v_topic, v_les, xj #>> '{}', 'written', xi, false);
        end if;
        begin
          insert into public.syllabus_items (subject_id, topic_name, topic_sort, objectives, parent_title, title, sort_order)
          select v_sub, tj->>'name', ti, obj, sj->>'title', xj #>> '{}', xi
           where not exists (select 1 from public.syllabus_items x where x.subject_id = v_sub and lower(x.topic_name) = lower(tj->>'name') and lower(coalesce(x.parent_title, '')) = lower(sj->>'title') and lower(x.title) = lower(xj #>> '{}'));
        exception when undefined_table then null; end;
      end loop;
    end loop;
  end loop;
  for r in select t.id, t.name from public.topics t where t.subject_id = v_sub and not (lower(t.name) = any(names)) loop
    if exists (select 1 from public.lessons l where l.topic_id = r.id) or exists (select 1 from public.questions q where q.topic_id = r.id)
      then kept := kept || ' | ' || r.name; else delete from public.topics where id = r.id; end if;
  end loop;
  if kept <> '' then raise notice '% - old topics kept because they hold content (rename or merge in Content): %', split_part(p_name, '|', 1), kept; end if;
end;
$$;
revoke execute on function public.seed_syllabus(text, text, jsonb) from public, anon, authenticated;
grant  execute on function public.subject_overview(bigint) to authenticated;
