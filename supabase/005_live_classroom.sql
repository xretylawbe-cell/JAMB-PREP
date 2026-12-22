-- =====================================================================
-- JAMB Prep Academy - Migration 005: live classroom
-- Run AFTER 004. Safe to re-run.
-- Delivery modes per class: link (Zoom/Meet), stream (video embed + chat),
-- chat (text classroom).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Class session fields
-- ---------------------------------------------------------------------
alter table public.class_sessions
  add column if not exists delivery text not null default 'link'
    check (delivery in ('link','stream','chat')),
  add column if not exists stream_url text,
  add column if not exists chat_mode text not null default 'locked'
    check (chat_mode in ('locked','open','speaker')),
  add column if not exists speaker_id uuid,
  add column if not exists is_live boolean not null default false;

create or replace function public.can_view_session(p_session bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_academy_staff() or exists (
    select 1 from public.class_sessions s
    where s.id = p_session and s.is_published and (
      (s.subject_id is not null and public.has_feature_access(s.subject_id, 'classes'))
      or (s.subject_id is null and public.has_any_access())));
$$;

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create table if not exists public.polls (
  id bigint generated always as identity primary key,
  session_id bigint not null references public.class_sessions(id) on delete cascade,
  question text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.poll_options (
  id bigint generated always as identity primary key,
  poll_id bigint not null references public.polls(id) on delete cascade,
  label text not null
);
create table if not exists public.poll_answers (          -- hidden from students
  poll_id bigint primary key references public.polls(id) on delete cascade,
  correct_option_id bigint not null references public.poll_options(id) on delete cascade
);
create table if not exists public.poll_votes (
  id bigint generated always as identity primary key,
  poll_id bigint not null references public.polls(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  option_id bigint not null references public.poll_options(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (poll_id, student_id)
);
create table if not exists public.class_messages (
  id bigint generated always as identity primary key,
  session_id bigint not null references public.class_sessions(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  kind text not null default 'text' check (kind in ('text','poll')),
  body text,
  poll_id bigint references public.polls(id) on delete cascade,
  release_at timestamptz,                      -- when a prepared message goes out
  is_released boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists class_messages_session_idx on public.class_messages (session_id, created_at);
create table if not exists public.message_likes (
  message_id bigint not null references public.class_messages(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  primary key (message_id, student_id)
);
create table if not exists public.class_reactions (
  id bigint generated always as identity primary key,
  session_id bigint not null references public.class_sessions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now()
);
create index if not exists class_reactions_idx on public.class_reactions (session_id, created_at);
create table if not exists public.class_hands (
  session_id bigint not null references public.class_sessions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  raised_at timestamptz not null default now(),
  primary key (session_id, student_id)
);

-- ---------------------------------------------------------------------
-- 3. RLS: read-only for students; all writes go through the functions
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['polls','poll_options','poll_answers','poll_votes','class_messages',
                           'message_likes','class_reactions','class_hands'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Staff manage" on public.%I', t);
    execute format('create policy "Staff manage" on public.%I for all to authenticated
                    using (public.is_academy_staff()) with check (public.is_academy_staff())', t);
  end loop;
end $$;

drop policy if exists "Read messages" on public.class_messages;
create policy "Read messages" on public.class_messages for select to authenticated
  using (is_released and public.can_view_session(session_id));
drop policy if exists "Read reactions" on public.class_reactions;
create policy "Read reactions" on public.class_reactions for select to authenticated
  using (public.can_view_session(session_id));
drop policy if exists "Read own hand" on public.class_hands;
create policy "Read own hand" on public.class_hands for select to authenticated
  using (student_id = auth.uid());
drop policy if exists "Read own votes" on public.poll_votes;
create policy "Read own votes" on public.poll_votes for select to authenticated
  using (student_id = auth.uid());

-- realtime for instant chat, class status and floating reactions
do $$
declare t text;
begin
  foreach t in array array['class_messages','class_sessions','class_reactions'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when others then null;   -- already added
    end;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 4. Poll JSON helper (counts and the right answer appear only after the
--    student has confirmed their vote; staff always see them)
-- ---------------------------------------------------------------------
create or replace function public._poll_json(p_poll bigint, p_uid uuid, p_staff boolean)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_vote bigint; v_correct bigint; v_show boolean;
begin
  select option_id into v_vote from public.poll_votes where poll_id = p_poll and student_id = p_uid;
  select correct_option_id into v_correct from public.poll_answers where poll_id = p_poll;
  v_show := p_staff or v_vote is not null;
  return jsonb_build_object(
    'id', p_poll,
    'question', (select question from public.polls where id = p_poll),
    'voted', v_vote,
    'correct_option_id', case when v_show then v_correct end,
    'total', case when v_show then (select count(*) from public.poll_votes where poll_id = p_poll) end,
    'options', (select jsonb_agg(jsonb_build_object(
                  'id', o.id, 'label', o.label,
                  'count', case when v_show then
                    (select count(*) from public.poll_votes v where v.option_id = o.id) end
                ) order by o.id)
                from public.poll_options o where o.poll_id = p_poll));
end;
$$;

-- ---------------------------------------------------------------------
-- 5. The one call the classroom screen uses to draw everything
-- ---------------------------------------------------------------------
create or replace function public.class_feed(p_session bigint)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.class_sessions%rowtype; v_uid uuid := auth.uid(); v_staff boolean := public.is_academy_staff();
begin
  if not public.can_view_session(p_session) then raise exception 'Class not available'; end if;
  select * into s from public.class_sessions where id = p_session;
  return jsonb_build_object(
    'me', v_uid,
    'session', jsonb_build_object('id', s.id, 'title', s.title, 'delivery', s.delivery,
        'stream_url', s.stream_url, 'meeting_url', s.meeting_url, 'is_live', s.is_live,
        'chat_mode', s.chat_mode, 'speaker_id', s.speaker_id),
    'hand', exists (select 1 from public.class_hands h where h.session_id = p_session and h.student_id = v_uid),
    'hands', case when v_staff then (
        select coalesce(jsonb_agg(jsonb_build_object('student_id', h.student_id, 'name', p.full_name)
                                  order by h.raised_at), '[]'::jsonb)
        from public.class_hands h join public.profiles p on p.id = h.student_id
        where h.session_id = p_session) else '[]'::jsonb end,
    'messages', (
      select coalesce(jsonb_agg(m.j order by m.ts, m.id), '[]'::jsonb)
      from (
        select cm.id, cm.created_at as ts, jsonb_build_object(
          'id', cm.id, 'kind', cm.kind, 'body', cm.body, 'released', cm.is_released,
          'release_at', cm.release_at,
          'sender', coalesce(p.full_name, 'Teacher'),
          'staff', coalesce(p.role in ('admin','teacher'), false),
          'likes', (select count(*) from public.message_likes l where l.message_id = cm.id),
          'liked', exists (select 1 from public.message_likes l
                           where l.message_id = cm.id and l.student_id = v_uid),
          'poll', case when cm.poll_id is null then null
                       else public._poll_json(cm.poll_id, v_uid, v_staff) end) as j
        from (select * from public.class_messages
              where session_id = p_session and (is_released or v_staff)
              order by created_at desc, id desc limit 100) cm
        left join public.profiles p on p.id = cm.sender_id) m));
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Actions
-- ---------------------------------------------------------------------
-- prepared messages go out when their time comes (any open classroom triggers this)
create or replace function public.release_due(p_session bigint)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  update public.class_messages set is_released = true, created_at = now()
   where session_id = p_session and not is_released and release_at <= now();
  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.send_message(p_session bigint, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.class_sessions%rowtype; b text := trim(coalesce(p_body, ''));
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if not public.can_view_session(p_session) then raise exception 'Class not available'; end if;
  select * into s from public.class_sessions where id = p_session for update;
  if not s.is_live then raise exception 'This class is not live right now'; end if;
  if b = '' or length(b) > 500 then raise exception 'Write between 1 and 500 characters'; end if;
  if s.chat_mode = 'locked' or (s.chat_mode = 'speaker' and s.speaker_id is distinct from auth.uid()) then
    raise exception 'Chat is locked. Raise your hand to ask a question.';
  end if;
  if exists (select 1 from public.class_messages
             where session_id = p_session and sender_id = auth.uid()
               and created_at > now() - interval '1 second') then
    raise exception 'Slow down a little';
  end if;
  insert into public.class_messages (session_id, sender_id, kind, body)
  values (p_session, auth.uid(), 'text', b);
  if s.chat_mode = 'speaker' then       -- one message, then the chat locks again
    update public.class_sessions set chat_mode = 'locked', speaker_id = null where id = p_session;
    delete from public.class_hands where session_id = p_session and student_id = auth.uid();
  end if;
end;
$$;

create or replace function public.toggle_hand(p_session bigint)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not public.can_view_session(p_session) then raise exception 'Class not available'; end if;
  if exists (select 1 from public.class_hands where session_id = p_session and student_id = auth.uid()) then
    delete from public.class_hands where session_id = p_session and student_id = auth.uid();
    return false;
  end if;
  if not exists (select 1 from public.class_sessions where id = p_session and is_live) then
    raise exception 'This class is not live right now';
  end if;
  insert into public.class_hands (session_id, student_id) values (p_session, auth.uid());
  return true;
end;
$$;

create or replace function public.react(p_session bigint, p_emoji text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_emoji <> all (array['❤️','👏','🔥','😂','👍','🙏']) then raise exception 'Reaction not allowed'; end if;
  if not public.can_view_session(p_session) then raise exception 'Class not available'; end if;
  if exists (select 1 from public.class_reactions
             where session_id = p_session and student_id = auth.uid()
               and created_at > now() - interval '1 second') then return; end if;
  insert into public.class_reactions (session_id, student_id, emoji)
  values (p_session, auth.uid(), p_emoji);
  if random() < 0.02 then
    delete from public.class_reactions where created_at < now() - interval '1 day';
  end if;
end;
$$;

create or replace function public.toggle_like(p_message bigint)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_session bigint;
begin
  select session_id into v_session from public.class_messages where id = p_message and is_released;
  if v_session is null or not public.can_view_session(v_session) then raise exception 'Message not available'; end if;
  if exists (select 1 from public.message_likes where message_id = p_message and student_id = auth.uid()) then
    delete from public.message_likes where message_id = p_message and student_id = auth.uid();
    return false;
  end if;
  insert into public.message_likes (message_id, student_id) values (p_message, auth.uid());
  return true;
end;
$$;

-- A vote is final. The result (right or wrong, and the counts) comes back at once.
create or replace function public.vote_poll(p_poll bigint, p_option bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_session bigint;
begin
  select session_id into v_session from public.polls where id = p_poll;
  if v_session is null or not public.can_view_session(v_session) then raise exception 'Poll not available'; end if;
  if not exists (select 1 from public.poll_options where id = p_option and poll_id = p_poll) then
    raise exception 'Choose one of the options';
  end if;
  if exists (select 1 from public.poll_votes where poll_id = p_poll and student_id = auth.uid()) then
    raise exception 'You already answered this poll';
  end if;
  insert into public.poll_votes (poll_id, student_id, option_id) values (p_poll, auth.uid(), p_option);
  return public._poll_json(p_poll, auth.uid(), false);
end;
$$;

-- Staff: a poll as a chat message, sent now or at a set time.
-- p_correct is the 1-based position of the right option (null = opinion poll).
create or replace function public.create_poll(
  p_session bigint, p_question text, p_options text[], p_correct int,
  p_release_at timestamptz default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_poll bigint; v_opt bigint; i int;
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
  insert into public.class_messages (session_id, sender_id, kind, body, poll_id, release_at, is_released)
  values (p_session, auth.uid(), 'poll', trim(p_question), v_poll, p_release_at,
          p_release_at is null or p_release_at <= now());
  return v_poll;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Permissions
-- ---------------------------------------------------------------------
revoke execute on function public._poll_json(bigint, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.class_feed(bigint)          from public, anon;
revoke execute on function public.release_due(bigint)         from public, anon;
revoke execute on function public.send_message(bigint, text)  from public, anon;
revoke execute on function public.toggle_hand(bigint)         from public, anon;
revoke execute on function public.react(bigint, text)         from public, anon;
revoke execute on function public.toggle_like(bigint)         from public, anon;
revoke execute on function public.vote_poll(bigint, bigint)   from public, anon;
revoke execute on function public.create_poll(bigint, text, text[], int, timestamptz) from public, anon;
grant execute on function public.class_feed(bigint)          to authenticated;
grant execute on function public.release_due(bigint)         to authenticated;
grant execute on function public.send_message(bigint, text)  to authenticated;
grant execute on function public.toggle_hand(bigint)         to authenticated;
grant execute on function public.react(bigint, text)         to authenticated;
grant execute on function public.toggle_like(bigint)         to authenticated;
grant execute on function public.vote_poll(bigint, bigint)   to authenticated;
grant execute on function public.create_poll(bigint, text, text[], int, timestamptz) to authenticated;
