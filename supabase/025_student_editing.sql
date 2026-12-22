-- =====================================================================
-- Qorevia JAMB Prep - Migration 025: more things staff can edit on a student
--   * set an exact access end date for a course
--   * change a student's course (keeps their time)
--   * show / hide a student on the leaderboard
--   * ADMIN ONLY: correct a student's login email, or set a temporary password
-- Run AFTER 020. Safe to re-run.
-- =====================================================================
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
        'suspended_reason', p.suspended_reason, 'suspended_at', p.suspended_at, 'hide_leaderboard', coalesce(p.leaderboard_opt_out, false),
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


create or replace function public.student_set_expiry(p_student uuid, p_course bigint, p_until date)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v timestamptz;
begin
  perform public._need_students();
  if p_until is null or p_until < date '2020-01-01' or p_until > (current_date + interval '10 years') then
    raise exception 'Choose a sensible date';
  end if;
  v := ((p_until::timestamp + interval '23 hours 59 minutes') at time zone 'Africa/Lagos');
  update public.student_courses set access_until = v where student_id = p_student and course_id = p_course;
  if not found then raise exception 'The student is not registered for that course'; end if;
  return v;
end; $$;

create or replace function public.student_change_course(p_student uuid, p_from bigint, p_to bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  if p_from = p_to then raise exception 'Choose a different course'; end if;
  if exists (select 1 from public.student_courses where student_id = p_student and course_id = p_to) then
    raise exception 'The student already has that course';
  end if;
  update public.student_courses set course_id = p_to where student_id = p_student and course_id = p_from;
  if not found then raise exception 'The student is not registered for the course you are changing'; end if;
end; $$;

create or replace function public.student_set_leaderboard(p_student uuid, p_hide boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._need_students();
  update public.profiles set leaderboard_opt_out = coalesce(p_hide, false) where id = p_student and role = 'student';
end; $$;

-- Login email: admin only. Changes the email the student signs in with.
create or replace function public.student_set_email(p_student uuid, p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, '')));
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then raise exception 'Only an admin can change a login email'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'That does not look like an email address'; end if;
  if exists (select 1 from auth.users where lower(email) = e and id <> p_student) then raise exception 'Another account already uses that email'; end if;
  if not exists (select 1 from public.profiles where id = p_student and role = 'student') then raise exception 'Student not found'; end if;
  update auth.users set email = e, email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now() where id = p_student;
  update auth.identities set identity_data = coalesce(identity_data, '{}'::jsonb) || jsonb_build_object('email', e), updated_at = now()
   where user_id = p_student and provider = 'email';
  update public.profiles set email = e where id = p_student;
end; $$;

-- Temporary password: admin only (needs the pgcrypto extension, which Supabase has by default)
create or replace function public.student_set_password(p_student uuid, p_password text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then raise exception 'Only an admin can set a password'; end if;
  if length(coalesce(p_password, '')) < 8 then raise exception 'The password must be at least 8 characters'; end if;
  if not exists (select 1 from public.profiles where id = p_student and role = 'student') then raise exception 'Student not found'; end if;
  begin
    update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now() where id = p_student;
  exception when undefined_function or invalid_schema_name then
    raise exception 'Password tools are not available here. Use Supabase > Authentication > Users > Send password recovery instead.';
  end;
end; $$;

do $$ declare f text; begin
  foreach f in array array['student_detail(uuid)','student_set_expiry(uuid,bigint,date)','student_change_course(uuid,bigint,bigint)',
    'student_set_leaderboard(uuid,boolean)','student_set_email(uuid,text)','student_set_password(uuid,text)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
