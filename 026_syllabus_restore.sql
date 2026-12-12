-- =====================================================================
-- Qorevia JAMB Prep - Migration 026: remember the official syllabus so deleted items can be restored
--   * syllabus_items : every official topic / subtopic / sub-subtopic the loader has seen
--   * syllabus_missing(subject) : how many of them have been deleted from the app
--   * restore_syllabus(subject) : puts the deleted ones back (as hidden drafts)
-- Run AFTER 017. Then re-run 018, 021, 022 and 023 ONCE (they are safe to re-run and never overwrite your work):
-- that fills syllabus_items. After that the Studio can tell when you have deleted something and restore it.
-- =====================================================================
create table if not exists public.syllabus_items (
  id          bigint generated always as identity primary key,
  subject_id  bigint not null references public.subjects(id) on delete cascade,
  topic_name  text   not null,
  topic_sort  int    not null default 0,
  objectives  text,
  parent_title text,
  title       text   not null,
  sort_order  int    not null default 0
);
create unique index if not exists syllabus_items_uq on public.syllabus_items (subject_id, lower(topic_name), lower(coalesce(parent_title, '')), lower(title));
alter table public.syllabus_items enable row level security;
drop policy if exists "Staff read syllabus items" on public.syllabus_items;
create policy "Staff read syllabus items" on public.syllabus_items for select using (public.is_academy_staff());
grant select on public.syllabus_items to authenticated;

create or replace function public.syllabus_missing(p_subject bigint)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_topics int; v_items int;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  select count(distinct lower(si.topic_name)) into v_topics from public.syllabus_items si
   where si.subject_id = p_subject
     and not exists (select 1 from public.topics t where t.subject_id = p_subject and lower(t.name) = lower(si.topic_name));
  select count(*) into v_items from public.syllabus_items si
    join public.topics t on t.subject_id = si.subject_id and lower(t.name) = lower(si.topic_name)
   where si.subject_id = p_subject
     and not exists (
       select 1 from public.lessons l
        where l.topic_id = t.id and lower(l.title) = lower(si.title)
          and ((si.parent_title is null and l.parent_id is null)
            or (si.parent_title is not null and exists (select 1 from public.lessons pl where pl.id = l.parent_id and lower(pl.title) = lower(si.parent_title)))));
  return jsonb_build_object('topics', v_topics, 'items', v_items);
end; $$;

create or replace function public.restore_syllabus(p_subject bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; v_topic bigint; v_parent bigint; nt int := 0; ni int := 0;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  -- 1. topics that were deleted
  for r in select distinct on (lower(si.topic_name)) si.topic_name, si.topic_sort, si.objectives
             from public.syllabus_items si where si.subject_id = p_subject order by lower(si.topic_name), si.topic_sort loop
    if not exists (select 1 from public.topics t where t.subject_id = p_subject and lower(t.name) = lower(r.topic_name)) then
      insert into public.topics (subject_id, name, sort_order, is_published, objectives) values (p_subject, r.topic_name, r.topic_sort, true, r.objectives);
      nt := nt + 1;
    end if;
  end loop;
  -- 2. subtopics, then sub-subtopics, that were deleted
  for r in select si.* from public.syllabus_items si where si.subject_id = p_subject and si.parent_title is null order by si.topic_sort, si.sort_order loop
    select id into v_topic from public.topics where subject_id = p_subject and lower(name) = lower(r.topic_name) limit 1;
    if v_topic is not null and not exists (select 1 from public.lessons where topic_id = v_topic and parent_id is null and lower(title) = lower(r.title)) then
      insert into public.lessons (topic_id, title, lesson_type, sort_order, is_published) values (v_topic, r.title, 'written', r.sort_order, false); ni := ni + 1;
    end if;
  end loop;
  for r in select si.* from public.syllabus_items si where si.subject_id = p_subject and si.parent_title is not null order by si.topic_sort, si.sort_order loop
    select id into v_topic from public.topics where subject_id = p_subject and lower(name) = lower(r.topic_name) limit 1;
    select id into v_parent from public.lessons where topic_id = v_topic and parent_id is null and lower(title) = lower(r.parent_title) limit 1;
    if v_topic is not null and v_parent is not null and not exists (select 1 from public.lessons where topic_id = v_topic and parent_id = v_parent and lower(title) = lower(r.title)) then
      insert into public.lessons (topic_id, parent_id, title, lesson_type, sort_order, is_published) values (v_topic, v_parent, r.title, 'written', r.sort_order, false); ni := ni + 1;
    end if;
  end loop;
  return jsonb_build_object('topics', nt, 'items', ni);
end; $$;
revoke execute on function public.syllabus_missing(bigint) from public, anon;
revoke execute on function public.restore_syllabus(bigint) from public, anon;
grant  execute on function public.syllabus_missing(bigint) to authenticated;
grant  execute on function public.restore_syllabus(bigint) to authenticated;

-- the loader (same as in 017/021-023): it now also records every official item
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
