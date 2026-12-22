-- =====================================================================
-- JAMB Prep Academy - Migration 010
-- 1) Redeem codes: 5 wrong tries, then a 15 minute wait
-- 2) Voice notes in the classroom (students and teachers) and a
--    "Voice note" block for class flows
-- Run AFTER 009. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Redeem code attempt limits
-- ---------------------------------------------------------------------
create table if not exists public.code_attempts (
  id bigint generated always as identity primary key,
  student_id uuid not null,
  at timestamptz not null default now()
);
create index if not exists code_attempts_idx on public.code_attempts (student_id, at);
alter table public.code_attempts enable row level security;   -- no policies: only the function touches it

-- the original function becomes the inner worker (runs once, on first install)
do $$
begin
  if exists (select 1 from pg_proc
              where proname = 'redeem_code' and pronamespace = 'public'::regnamespace
                and prorettype = 'int4'::regtype) then
    alter function public.redeem_code(text) rename to _redeem_inner;
  end if;
end $$;

-- new front door: never raises for a bad code, so the failed try can be counted
create or replace function public.redeem_code(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_days int;
begin
  if v_uid is null then return jsonb_build_object('ok', false, 'message', 'Please sign in first'); end if;
  if (select count(*) from public.code_attempts
       where student_id = v_uid and at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('ok', false,
      'message', 'Too many wrong codes. Please try again in 15 minutes.');
  end if;
  begin
    v_days := public._redeem_inner(p_code);
    return jsonb_build_object('ok', true, 'days', v_days);
  exception when others then
    insert into public.code_attempts (student_id) values (v_uid);
    if random() < 0.05 then delete from public.code_attempts where at < now() - interval '1 day'; end if;
    return jsonb_build_object('ok', false, 'message', sqlerrm);
  end;
end;
$$;

revoke execute on function public._redeem_inner(text) from public, anon, authenticated;
revoke execute on function public.redeem_code(text)   from public, anon;
grant  execute on function public.redeem_code(text)   to authenticated;

-- ---------------------------------------------------------------------
-- 2. Voice notes
-- ---------------------------------------------------------------------
alter table public.class_messages drop constraint if exists class_messages_kind_check;
alter table public.class_messages add constraint class_messages_kind_check
  check (kind in ('text','poll','image','file','audio'));
alter table public.class_flow_steps drop constraint if exists class_flow_steps_kind_check;
alter table public.class_flow_steps add constraint class_flow_steps_kind_check
  check (kind in ('text','image','file','audio','poll','delay','chat_open','chat_lock','end'));

-- students upload voice notes into their own folder (3 MB limit, public to read)
insert into storage.buckets (id, name, public, file_size_limit)
values ('class-voice', 'class-voice', true, 3145728)
on conflict (id) do update set file_size_limit = excluded.file_size_limit;
drop policy if exists "voice upload own" on storage.objects;
create policy "voice upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'class-voice' and (storage.foldername(name))[1] = auth.uid()::text);

-- one function for text and voice, same rules (live, chat open or your turn, slow down)
drop function if exists public.send_message(bigint, text);
create or replace function public.send_message(p_session bigint, p_body text, p_audio text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.class_sessions%rowtype; b text := trim(coalesce(p_body, '')); v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;
  if not public.can_view_session(p_session) then raise exception 'Class not available'; end if;
  select * into s from public.class_sessions where id = p_session for update;
  if not s.is_live then raise exception 'This class is not live right now'; end if;
  if p_audio is not null then
    if p_audio not like ('%/storage/v1/object/public/class-voice/' || v_uid::text || '/%') then
      raise exception 'Invalid voice note';
    end if;
  elsif b = '' or length(b) > 500 then
    raise exception 'Write between 1 and 500 characters';
  end if;
  if s.chat_mode = 'locked' or (s.chat_mode = 'speaker' and s.speaker_id is distinct from v_uid) then
    raise exception 'Chat is locked. Raise your hand to ask a question.';
  end if;
  if exists (select 1 from public.class_messages
             where session_id = p_session and sender_id = v_uid
               and created_at > now() - interval '1 second') then
    raise exception 'Slow down a little';
  end if;
  insert into public.class_messages (session_id, sender_id, kind, body, media_url)
  values (p_session, v_uid, case when p_audio is not null then 'audio' else 'text' end,
          case when p_audio is null then b end, p_audio);
  if s.chat_mode = 'speaker' then
    update public.class_sessions set chat_mode = 'locked', speaker_id = null where id = p_session;
    delete from public.class_hands where session_id = p_session and student_id = v_uid;
  end if;
end;
$$;
revoke execute on function public.send_message(bigint, text, text) from public, anon;
grant  execute on function public.send_message(bigint, text, text) to authenticated;

-- the class flow can play a voice note block
do $$
declare d text;
begin
  d := pg_get_functiondef('public._advance_flow(bigint)'::regprocedure);
  if d not like '%''audio''%' then
    d := regexp_replace(d, 'when ''delay''\s+then',
      'when ''audio'' then insert into public.class_messages (session_id, sender_id, kind, body, media_url) values (p_id, v_sender, ''audio'', st.body, st.media_url); when ''delay'' then');
    execute d;
  end if;
end $$;
