-- =====================================================================
-- Qorevia JAMB Prep - Migration 020: student management
-- Staff with the "students" access (admins always) can: search and filter students,
-- open a full profile, give / extend / remove course access, suspend or restore an
-- account, edit contact details, message a student, keep private notes, and (admin only)
-- delete an account. Everything runs through checked functions; students cannot call them.
-- Run AFTER 019. Safe to re-run.
-- =====================================================================
alter table public.profiles
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists is_suspended boolean not null default false,
  add column if not exists suspended_reason text,
  add column if not exists suspended_at timestamptz;

create table if not exists public.student_notes (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid,
  note text not null,
  created_at timestamptz not null default now()
);
alter table public.student_notes enable row level security;   -- no policies: reachable only through the functions below

create or replace function public._need_students()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.has_perm('students')) then raise exception 'You do not have access to manage students'; end if;
end; $$;

-- A suspended student can no longer read any lessons or questions
create or replace function public.can_see_subject(p_subject bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_academy_staff()
      or (
        not coalesce((select p.is_suspended from public.profiles p where p.id = auth.uid()), false)
        and (
          exists (select 1 from public.subjects s where s.id = p_subject and s.visible_to_all)
          or exists (select 1 from public.student_courses sc
                       join public.course_subjects cs on cs.course_id = sc.course_id
                      where sc.student_id = auth.uid() and cs.subject_id = p_subject)
        )
      );
$$;

-- ---------- overview numbers ----------
create or replace function public.student_summary()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._need_students();
  return jsonb_build_object(
    'total',     (select count(*) from public.profiles where role = 'student'),
    'active',    (select count(*) from public.profiles p where p.role = 'student' and not p.is_suspended
                   and exists (select 1 from public.student_courses sc where sc.student_id = p.id and sc.access_until > now())),
    'expired',   (select count(*) from public.profiles p where p.role = 'student' and not p.is_suspended
                   and exists (select 1 from public.student_courses sc where sc.student_id = p.id)
                   and not exists (select 1 from public.student_courses sc where sc.student_id = p.id and sc.access_until > now())),
    'no_course', (select count(*) from public.profiles p where p.role = 'student'
                   and not exists (select 1 from public.student_courses sc where sc.student_id = p.id)),
    'suspended', (select count(*) from public.profiles where role = 'student' and is_suspended),
    'new_week',  (select count(*) from public.profiles where role = 'student' and created_at > now() - interval '7 days'));
end; $$;

-- ---------- the list ----------
create or replace function public._student_ids(p_search text, p_course bigint, p_status text)
returns setof uuid language sql stable security definer set search_path = public as $$
  select p.id from public.profiles p
   where p.role = 'student'
     and (nullif(trim(coalesce(p_search, '')), '') is null
          or p.full_name ilike '%' || trim(p_search) || '%' or p.email ilike '%' || trim(p_search) || '%'
          or coalesce(p.phone, '') ilike '%' || trim(p_search) || '%')
     and (p_course is null or exists (select 1 from public.student_courses sc where sc.student_id = p.id and sc.course_id = p_course))
     and (case coalesce(p_status, 'all')
            when 'active'    then not p.is_suspended and exists (select 1 from public.student_courses sc where sc.student_id = p.id and sc.access_until > now())
            when 'expired'   then not p.is_suspended and exists (select 1 from public.student_courses sc where sc.student_id = p.id)
                                  and not exists (select 1 from public.student_courses sc where sc.student_id = p.id and sc.access_until > now())
            when 'no_course' then not exists (select 1 from public.student_courses sc where sc.student_id = p.id)
            when 'suspended' then p.is_suspended
            else true end);
$$;

create or replace function public.student_list(
  p_search text default null, p_course bigint default null, p_status text default 'all',
  p_limit int default 30, p_offset int default 0)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_total int; v_rows jsonb;
begin
  perform public._need_students();
  select count(*) into v_total from public._student_ids(p_search, p_course, p_status);
  select coalesce(jsonb_agg(t.x order by t.j desc), '[]'::jsonb) into v_rows from (
    select p.created_at as j, jsonb_build_object(
      'id', p.id, 'name', p.full_name, 'email', p.email, 'phone', p.phone,
      'joined', p.created_at, 'suspended', p.is_suspended,
      'courses', (select coalesce(jsonb_agg(c.name order by c.name), '[]'::jsonb) from public.student_courses sc join public.courses c on c.id = sc.course_id where sc.student_id = p.id),
      'access_until', (select max(sc.access_until) from public.student_courses sc where sc.student_id = p.id),
      'tests', (select count(*) from public.exam_attempts e where e.student_id = p.id and e.status = 'submitted'),
      'lessons', (select count(*) from public.lesson_progress l where l.student_id = p.id and l.completed)
    ) as x
    from public.profiles p
    where p.id in (select public._student_ids(p_search, p_course, p_status))
    order by p.created_at desc
    limit greatest(least(coalesce(p_limit, 30), 100), 1) offset greatest(coalesce(p_offset, 0), 0)
  ) t;
  return jsonb_build_object('total', v_total, 'rows', v_rows);
end; $$;

-- ---------- one student, everything ----------
create or replace function public.student_detail(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p public.profiles; v jsonb;
begin
  perform public._need_students();
  select * into p from public.profiles where id = p_id;
  if p.id is null then raise exception 'Student not found'; end if;
  v := jsonb_build_object(
    'profile', jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email, 'phone', p.phone, 'role', p.role,
        'joined', p.created_at, 'referral_code', p.referral_code, 'suspended', p.is_suspended,
        'suspended_reason', p.suspended_reason, 'suspended_at', p.suspended_at,
        'referred_by', (select r.full_name from public.profiles r where r.id = p.referred_by)),
    'courses', (select coalesce(jsonb_agg(jsonb_build_object('course_id', sc.course_id, 'name', c.name,
                   'access_until', sc.access_until, 'since', sc.created_at) order by sc.created_at), '[]'::jsonb)
                from public.student_courses sc join public.courses c on c.id = sc.course_id where sc.student_id = p.id),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('reference', y.reference, 'naira', y.amount_kobo / 100, 'months', y.months,
                   'status', y.status, 'created_at', y.created_at, 'paid_at', y.paid_at) order by y.created_at desc), '[]'::jsonb)
                 from (select * from public.payments where student_id = p.id order by created_at desc limit 20) y),
    'paid_total', (select coalesce(sum(amount_kobo), 0) / 100 from public.payments where student_id = p.id and status = 'success'),
    'free_days', (select coalesce(sum(days), 0) from public.free_day_ledger where student_id = p.id),
    'free_log', (select coalesce(jsonb_agg(jsonb_build_object('days', f.days, 'reason', f.reason, 'at', f.created_at) order by f.created_at desc), '[]'::jsonb)
                 from (select * from public.free_day_ledger where student_id = p.id order by created_at desc limit 10) f),
    'tests', jsonb_build_object(
        'count', (select count(*) from public.exam_attempts e where e.student_id = p.id and e.status = 'submitted'),
        'avg_percent', (select round(avg(100.0 * e.score / nullif(e.total_questions, 0)))
                          from public.exam_attempts e where e.student_id = p.id and e.status = 'submitted'),
        'recent', (select coalesce(jsonb_agg(jsonb_build_object('title', e.exam_title, 'score', e.score, 'total', e.total_questions,
                       'mode', e.mode, 'at', e.submitted_at) order by e.submitted_at desc), '[]'::jsonb)
                   from (select * from public.exam_attempts where student_id = p.id and status = 'submitted' order by submitted_at desc limit 8) e)),
    'lessons_done', (select count(*) from public.lesson_progress l where l.student_id = p.id and l.completed),
    'last_active', (select greatest(
                      (select max(submitted_at) from public.exam_attempts where student_id = p.id),
                      (select max(updated_at) from public.lesson_progress where student_id = p.id))),
    'referrals', jsonb_build_object(
        'made', (select count(*) from public.referrals where referrer_id = p.id),
        'reward_days', (select coalesce(sum(reward_days), 0) from public.referrals where referrer_id = p.id)),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'note', n.note, 'at', n.created_at,
                   'by', (select a.full_name from public.profiles a where a.id = n.author_id)) order by n.created_at desc), '[]'::jsonb)
              from (select * from public.student_notes where student_id = p.id order by created_at desc limit 30) n));
  return v;
end; $$;

-- ---------- actions ----------
create or replace function public.student_set_access(p_student uuid, p_course bigint, p_days int)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  perform public._need_students();
  if p_days is null or p_days < 1 or p_days > 3650 then raise exception 'Days must be between 1 and 3650'; end if;
  if not exists (select 1 from public.student_courses where student_id = p_student and course_id = p_course) then
    insert into public.student_courses (student_id, course_id) values (p_student, p_course);
  end if;
  v := public.admin_grant_days(p_student, p_course, p_days);
  return v;
end; $$;

create or replace function public.student_end_access(p_student uuid, p_course bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  update public.student_courses set access_until = now() - interval '1 second'
   where student_id = p_student and course_id = p_course;
end; $$;

create or replace function public.student_remove_course(p_student uuid, p_course bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  delete from public.student_courses where student_id = p_student and course_id = p_course;
end; $$;

create or replace function public.student_set_suspended(p_student uuid, p_on boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  if exists (select 1 from public.profiles where id = p_student and role <> 'student') then
    raise exception 'Only student accounts can be suspended here';
  end if;
  update public.profiles set is_suspended = p_on,
         suspended_reason = case when p_on then nullif(trim(coalesce(p_reason, '')), '') else null end,
         suspended_at = case when p_on then now() else null end
   where id = p_student;
end; $$;

create or replace function public.student_update_profile(p_student uuid, p_name text, p_phone text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  update public.profiles set full_name = nullif(trim(coalesce(p_name, '')), ''), phone = nullif(trim(coalesce(p_phone, '')), '')
   where id = p_student and role = 'student';
end; $$;

create or replace function public.student_add_note(p_student uuid, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  if coalesce(trim(p_note), '') = '' then raise exception 'Write the note first'; end if;
  insert into public.student_notes (student_id, author_id, note) values (p_student, auth.uid(), trim(p_note));
end; $$;

create or replace function public.student_delete_note(p_note bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  delete from public.student_notes where id = p_note;
end; $$;

create or replace function public.student_message(p_student uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  if coalesce(trim(p_title), '') = '' then raise exception 'Write a title'; end if;
  insert into public.notifications (title, body, audience, student_id, created_by)
  values (trim(p_title), nullif(trim(coalesce(p_body, '')), ''), 'student', p_student, auth.uid());
end; $$;

-- Deleting an account is permanent: admin only
create or replace function public.student_delete(p_student uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then raise exception 'Only an admin can delete an account'; end if;
  if exists (select 1 from public.profiles where id = p_student and role <> 'student') then raise exception 'Only student accounts can be deleted here'; end if;
  delete from auth.users where id = p_student;      -- cascades to the profile and everything attached to it
end; $$;

do $$ declare f text; begin
  foreach f in array array[
    'student_summary()','student_list(text,bigint,text,int,int)','_student_ids(text,bigint,text)','student_detail(uuid)','student_set_access(uuid,bigint,int)',
    'student_end_access(uuid,bigint)','student_remove_course(uuid,bigint)','student_set_suspended(uuid,boolean,text)',
    'student_update_profile(uuid,text,text)','student_add_note(uuid,text)','student_delete_note(bigint)',
    'student_message(uuid,text,text)','student_delete(uuid)','_need_students()'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
