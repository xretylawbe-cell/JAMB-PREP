-- =====================================================================
-- JAMB Prep Academy - Migration 011
-- 1) Tasks can carry the image to post, a caption to copy and a link
-- 2) Notifications (the bell): send to everyone, one course or one student
-- Run AFTER 010. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Task media
-- ---------------------------------------------------------------------
alter table public.tasks
  add column if not exists image_url text,
  add column if not exists caption text,
  add column if not exists link_url text;

-- one public bucket for pictures used in tasks and notifications
insert into storage.buckets (id, name, public) values ('content-media', 'content-media', true)
on conflict (id) do nothing;
drop policy if exists "content media staff write"  on storage.objects;
drop policy if exists "content media staff delete" on storage.objects;
create policy "content media staff write" on storage.objects for insert to authenticated
  with check (bucket_id = 'content-media' and public.is_academy_staff());
create policy "content media staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'content-media' and public.is_academy_staff());

-- ---------------------------------------------------------------------
-- 2. A new permission: "notify" (send notifications)
-- ---------------------------------------------------------------------
do $$
declare d text;
begin
  d := pg_get_functiondef('public.set_staff(text,text,text[])'::regprocedure);
  if d not like '%''notify''%' then
    d := replace(d, 'array[''courses'',''promos'',''tasks'',''payments'',''staff'']',
                    'array[''courses'',''promos'',''tasks'',''payments'',''staff'',''notify'']');
    execute d;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 3. Notifications
-- ---------------------------------------------------------------------
create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  title text not null,
  body text,
  image_url text,
  link_url text,
  audience text not null default 'all' check (audience in ('all','course','student')),
  course_id bigint references public.courses(id) on delete cascade,
  student_id uuid references public.profiles(id) on delete cascade,
  created_by uuid,
  created_at timestamptz not null default now(),
  expires_at timestamptz
);
create table if not exists public.notification_reads (
  notification_id bigint not null references public.notifications(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, student_id)
);
alter table public.notifications      enable row level security;
alter table public.notification_reads enable row level security;
drop policy if exists "Manage notifications" on public.notifications;
create policy "Manage notifications" on public.notifications for all to authenticated
  using (public.has_perm('notify')) with check (public.has_perm('notify'));
drop policy if exists "Read own reads" on public.notification_reads;
create policy "Read own reads" on public.notification_reads for select to authenticated
  using (student_id = auth.uid() or public.has_perm('notify'));

-- what the signed-in student is allowed to see
create or replace function public._my_notifications()
returns setof public.notifications language sql stable security definer set search_path = public as $$
  select n.* from public.notifications n
   where (n.expires_at is null or n.expires_at > now())
     and (n.audience = 'all'
          or (n.audience = 'course' and exists (select 1 from public.student_courses sc
                where sc.student_id = auth.uid() and sc.course_id = n.course_id))
          or (n.audience = 'student' and n.student_id = auth.uid()));
$$;

create or replace function public.my_notifications()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id, 'title', x.title, 'body', x.body, 'image_url', x.image_url,
           'link_url', x.link_url, 'created_at', x.created_at,
           'read', exists (select 1 from public.notification_reads r
                           where r.notification_id = x.id and r.student_id = auth.uid()))
           order by x.created_at desc), '[]'::jsonb)
  from (select * from public._my_notifications() order by created_at desc limit 50) x;
$$;

create or replace function public.unread_count()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public._my_notifications() n
   where not exists (select 1 from public.notification_reads r
                     where r.notification_id = n.id and r.student_id = auth.uid());
$$;

create or replace function public.mark_notifications_read()
returns void language sql security definer set search_path = public as $$
  insert into public.notification_reads (notification_id, student_id)
  select n.id, auth.uid() from public._my_notifications() n
  on conflict do nothing;
$$;

-- staff: send one
create or replace function public.send_notification(
  p_title text, p_body text, p_image text, p_link text,
  p_audience text, p_course bigint, p_email text, p_expires timestamptz)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_student uuid; v_id bigint;
begin
  if not public.has_perm('notify') then raise exception 'You do not have access to send notifications'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Write a title'; end if;
  if p_audience not in ('all','course','student') then raise exception 'Choose who gets it'; end if;
  if p_audience = 'course' and p_course is null then raise exception 'Choose a course'; end if;
  if p_audience = 'student' then
    select id into v_student from public.profiles where lower(email) = lower(trim(coalesce(p_email, '')));
    if v_student is null then raise exception 'No student found with that email'; end if;
  end if;
  insert into public.notifications (title, body, image_url, link_url, audience, course_id, student_id, created_by, expires_at)
  values (trim(p_title), nullif(trim(p_body), ''), nullif(p_image, ''), nullif(p_link, ''), p_audience,
          case when p_audience = 'course' then p_course end, v_student, auth.uid(), p_expires)
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public._my_notifications()          from public, anon, authenticated;
revoke execute on function public.my_notifications()           from public, anon;
revoke execute on function public.unread_count()               from public, anon;
revoke execute on function public.mark_notifications_read()    from public, anon;
revoke execute on function public.send_notification(text,text,text,text,text,bigint,text,timestamptz) from public, anon;
grant  execute on function public.my_notifications()           to authenticated;
grant  execute on function public.unread_count()               to authenticated;
grant  execute on function public.mark_notifications_read()    to authenticated;
grant  execute on function public.send_notification(text,text,text,text,text,bigint,text,timestamptz) to authenticated;
