-- =====================================================================
-- JAMB Prep Academy - Migration 006: automated class flows
-- A class is a list of blocks (text, image, file, poll, pause, chat
-- open/lock, end). At the class start time the database plays them in
-- order with the pauses you set, even when you are offline.
-- Run AFTER 005. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Columns and tables
-- ---------------------------------------------------------------------
alter table public.class_sessions
  add column if not exists auto_run boolean not null default true,
  add column if not exists flow_status text not null default 'idle'
    check (flow_status in ('idle','running','paused','done')),
  add column if not exists flow_pos int not null default 0,
  add column if not exists next_at timestamptz;

alter table public.class_messages
  add column if not exists media_url text,
  add column if not exists file_name text;
alter table public.class_messages drop constraint if exists class_messages_kind_check;
alter table public.class_messages add constraint class_messages_kind_check
  check (kind in ('text','poll','image','file'));

create table if not exists public.class_flow_steps (
  id bigint generated always as identity primary key,
  session_id bigint not null references public.class_sessions(id) on delete cascade,
  position int not null default 0,
  kind text not null check (kind in ('text','image','file','poll','delay','chat_open','chat_lock','end')),
  body text,
  media_url text,
  file_name text,
  delay_seconds int,
  poll_id bigint references public.polls(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists class_flow_steps_idx on public.class_flow_steps (session_id, position, id);
alter table public.class_flow_steps enable row level security;
drop policy if exists "Staff manage" on public.class_flow_steps;
create policy "Staff manage" on public.class_flow_steps for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

-- public bucket for images and files sent in classes; only staff can upload
insert into storage.buckets (id, name, public) values ('class-media', 'class-media', true)
on conflict (id) do nothing;
drop policy if exists "class media staff write"  on storage.objects;
drop policy if exists "class media staff delete" on storage.objects;
create policy "class media staff write" on storage.objects for insert to authenticated
  with check (bucket_id = 'class-media' and public.is_academy_staff());
create policy "class media staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'class-media' and public.is_academy_staff());

-- ---------------------------------------------------------------------
-- 2. The runner
-- ---------------------------------------------------------------------
create or replace function public._reset_class(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.class_messages where session_id = p_id;
  delete from public.poll_votes where poll_id in
    (select poll_id from public.class_flow_steps where session_id = p_id and poll_id is not null);
  delete from public.class_hands where session_id = p_id;
end;
$$;

-- plays every step that is due, stopping at the next pause
create or replace function public._advance_flow(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare
  s public.class_sessions%rowtype; st public.class_flow_steps%rowtype;
  g int := 0; v_sender uuid; v_next timestamptz; v_pos int; v_status text; v_mode text;
begin
  select * into s from public.class_sessions where id = p_id for update;
  if not found or s.flow_status <> 'running' then return; end if;
  v_sender := coalesce(s.teacher_id,
    (select id from public.profiles where role in ('admin','teacher') order by created_at limit 1));
  v_next := coalesce(s.next_at, now()); v_pos := s.flow_pos; v_status := 'running'; v_mode := s.chat_mode;
  if v_next < now() - interval '5 minutes' then v_next := now(); end if;   -- do not burst after downtime

  while v_status = 'running' and v_next <= now() and g < 100 loop
    g := g + 1;
    select * into st from public.class_flow_steps
     where session_id = p_id order by position, id offset v_pos limit 1;
    if not found then v_status := 'done'; exit; end if;
    v_pos := v_pos + 1;
    case st.kind
      when 'text' then
        insert into public.class_messages (session_id, sender_id, kind, body)
        values (p_id, v_sender, 'text', st.body);
      when 'image' then
        insert into public.class_messages (session_id, sender_id, kind, body, media_url)
        values (p_id, v_sender, 'image', st.body, st.media_url);
      when 'file' then
        insert into public.class_messages (session_id, sender_id, kind, body, media_url, file_name)
        values (p_id, v_sender, 'file', st.body, st.media_url, st.file_name);
      when 'poll' then
        if st.poll_id is not null then
          insert into public.class_messages (session_id, sender_id, kind, body, poll_id)
          values (p_id, v_sender, 'poll', (select question from public.polls where id = st.poll_id), st.poll_id);
        end if;
      when 'delay'     then v_next := v_next + make_interval(secs => coalesce(st.delay_seconds, 0));
      when 'chat_open' then v_mode := 'open';
      when 'chat_lock' then v_mode := 'locked';
      when 'end'       then v_status := 'done';
      else null;
    end case;
  end loop;

  update public.class_sessions
     set flow_pos = v_pos, next_at = v_next, flow_status = v_status,
         chat_mode = case when v_status = 'done' then 'locked' else v_mode end,
         speaker_id = case when v_status = 'done' or v_mode is distinct from s.chat_mode then null else speaker_id end,
         is_live = case when v_status = 'done' then false else is_live end
   where id = p_id;
end;
$$;

-- called every 10 seconds by pg_cron: starts classes whose time has come,
-- then advances every running class
create or replace function public.run_flows()
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select id from public.class_sessions cs
            where auto_run and delivery in ('chat','stream') and flow_status = 'idle' and is_published
              and starts_at is not null and starts_at <= now() and starts_at > now() - interval '12 hours'
              and exists (select 1 from public.class_flow_steps f where f.session_id = cs.id) loop
    perform public._reset_class(r.id);
    update public.class_sessions
       set is_live = true, flow_status = 'running', flow_pos = 0, next_at = now(),
           chat_mode = 'locked', speaker_id = null
     where id = r.id;
  end loop;
  for r in select id from public.class_sessions where flow_status = 'running' and next_at <= now() loop
    perform public._advance_flow(r.id);
  end loop;
end;
$$;

-- teacher buttons: start now, pause, resume, stop, reset
create or replace function public.flow_control(p_session bigint, p_action text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  if p_action = 'start' then
    perform public._reset_class(p_session);
    update public.class_sessions
       set is_live = true, flow_status = 'running', flow_pos = 0, next_at = now(),
           chat_mode = 'locked', speaker_id = null where id = p_session;
    perform public._advance_flow(p_session);
  elsif p_action = 'pause' then
    update public.class_sessions set flow_status = 'paused' where id = p_session and flow_status = 'running';
  elsif p_action = 'resume' then
    update public.class_sessions set flow_status = 'running', next_at = now()
     where id = p_session and flow_status = 'paused';
    perform public._advance_flow(p_session);
  elsif p_action = 'stop' then
    update public.class_sessions
       set flow_status = 'done', is_live = false, chat_mode = 'locked', speaker_id = null
     where id = p_session;
  elsif p_action = 'reset' then
    perform public._reset_class(p_session);
    update public.class_sessions
       set flow_status = 'idle', flow_pos = 0, next_at = null, is_live = false,
           chat_mode = 'locked', speaker_id = null, auto_run = false
     where id = p_session;
  else
    raise exception 'Unknown action';
  end if;
end;
$$;

-- a poll block: creates the poll and adds it to the end of the flow
create or replace function public.create_flow_poll(
  p_session bigint, p_question text, p_options text[], p_correct int)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_poll bigint; v_opt bigint; i int; v_step bigint;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  if coalesce(array_length(p_options, 1), 0) not between 2 and 6 then
    raise exception 'A poll needs 2 to 6 options';
  end if;
  if p_correct is not null and p_correct not between 1 and array_length(p_options, 1) then
    raise exception 'The correct option number is out of range';
  end if;
  insert into public.polls (session_id, question) values (p_session, trim(p_question)) returning id into v_poll;
  for i in 1..array_length(p_options, 1) loop
    insert into public.poll_options (poll_id, label) values (v_poll, trim(p_options[i])) returning id into v_opt;
    if i = p_correct then
      insert into public.poll_answers (poll_id, correct_option_id) values (v_poll, v_opt);
    end if;
  end loop;
  insert into public.class_flow_steps (session_id, position, kind, body, poll_id)
  values (p_session,
          coalesce((select max(position) from public.class_flow_steps where session_id = p_session), 0) + 10,
          'poll', trim(p_question), v_poll)
  returning id into v_step;
  return v_step;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Patch earlier functions (images/files in the feed, flow status,
--    and a safety net so open classrooms also nudge the runner)
-- ---------------------------------------------------------------------
do $$
declare d text;
begin
  d := pg_get_functiondef('public.class_feed(bigint)'::regprocedure);
  d := replace(d, '''body'', cm.body,',
                  '''body'', cm.body, ''media_url'', cm.media_url, ''file_name'', cm.file_name,');
  d := replace(d, '''speaker_id'', s.speaker_id)',
                  '''speaker_id'', s.speaker_id, ''flow_status'', s.flow_status, ''flow_pos'', s.flow_pos, ''next_at'', s.next_at, ''auto_run'', s.auto_run, ''starts_at'', s.starts_at)');
  execute d;
  d := pg_get_functiondef('public.release_due(bigint)'::regprocedure);
  d := replace(d, 'update public.class_messages set is_released = true, created_at = now()',
                  'perform public.run_flows(); update public.class_messages set is_released = true, created_at = now()');
  execute d;
end $$;

-- ---------------------------------------------------------------------
-- 4. Permissions
-- ---------------------------------------------------------------------
revoke execute on function public._reset_class(bigint)   from public, anon, authenticated;
revoke execute on function public._advance_flow(bigint)  from public, anon, authenticated;
revoke execute on function public.run_flows()            from public, anon, authenticated;
revoke execute on function public.flow_control(bigint, text) from public, anon;
revoke execute on function public.create_flow_poll(bigint, text, text[], int) from public, anon;
grant execute on function public.flow_control(bigint, text) to authenticated;
grant execute on function public.create_flow_poll(bigint, text, text[], int) to authenticated;

-- ---------------------------------------------------------------------
-- 5. The clock: run every 10 seconds with pg_cron.
--    If this block prints a notice, open Supabase > Database > Extensions,
--    enable "pg_cron", then run just this block again.
-- ---------------------------------------------------------------------
do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('run-class-flows', '10 seconds', 'select public.run_flows()');
exception when others then
  raise notice 'pg_cron is not enabled yet (%). Enable it in Database > Extensions and run this block again.', sqlerrm;
end $$;
