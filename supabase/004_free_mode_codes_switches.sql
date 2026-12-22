-- =====================================================================
-- JAMB Prep Academy - Migration 004
-- Free events (choose what is free), redeem codes, app switches,
-- one-course rule with an on/off switch, signup bonus.
-- Run AFTER 003. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Switches (all editable from the staff page)
-- ---------------------------------------------------------------------
insert into public.settings (key, value) values
  ('allow_multi_course', 'false'),   -- true = students may register more than one course
  ('payments_enabled',   'false'),   -- false = launch is free, students see no prices
  ('signup_bonus_days',  '0')        -- free days given when a new student picks their first course
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 2. Free events: during the window, the chosen features are free for
--    students who are enrolled (in one course, or in all courses).
--    features: lessons, classes, exams (one subject), jamb_mock
-- ---------------------------------------------------------------------
create table if not exists public.free_events (
  id bigint generated always as identity primary key,
  name text not null,
  course_id bigint references public.courses(id) on delete cascade,  -- null = all courses
  features text[] not null default array['lessons','classes','exams','jamb_mock'],
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.free_events enable row level security;
drop policy if exists "Staff manage free events" on public.free_events;
create policy "Staff manage free events" on public.free_events for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

create or replace function public.has_feature_access(p_subject_id bigint, p_feature text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_subject_access(p_subject_id) or exists (
    select 1
    from public.student_courses sc
    join public.course_subjects cs on cs.course_id = sc.course_id
    join public.free_events fe
      on fe.is_active and now() between fe.starts_at and fe.ends_at
     and p_feature = any (fe.features)
     and (fe.course_id is null or fe.course_id = sc.course_id)
    where sc.student_id = auth.uid() and cs.subject_id = p_subject_id);
$$;

create or replace function public.has_topic_access(p_topic_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_feature_access(
    (select t.subject_id from public.topics t where t.id = p_topic_id), 'lessons');
$$;

create or replace function public.has_any_access()
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_academy_staff()
    or exists (select 1 from public.student_courses sc
               where sc.student_id = auth.uid() and sc.access_until > now())
    or exists (select 1 from public.student_courses sc
               join public.free_events fe
                 on fe.is_active and now() between fe.starts_at and fe.ends_at
                and 'classes' = any (fe.features)
                and (fe.course_id is null or fe.course_id = sc.course_id)
               where sc.student_id = auth.uid());
$$;

drop policy if exists "Read published classes" on public.class_sessions;
create policy "Read published classes" on public.class_sessions for select to authenticated
  using (
    (is_published and (
        (subject_id is not null and public.has_feature_access(subject_id, 'classes'))
        or (subject_id is null and public.has_any_access())))
    or public.is_academy_staff());

-- exam functions: swap the access check to the feature-aware one
do $$
declare d text;
begin
  d := pg_get_functiondef('public.start_exam(bigint,int,int)'::regprocedure);
  execute replace(d, 'public.has_subject_access(p_subject_id)',
                     'public.has_feature_access(p_subject_id, ''exams'')');
  d := pg_get_functiondef('public.start_jamb_exam(bigint[])'::regprocedure);
  execute replace(d, 'public.has_subject_access(sid)',
                     'public.has_feature_access(sid, ''jamb_mock'')');
end $$;

-- what the student app shows on the home screen
create or replace function public.my_free_events()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', fe.name, 'ends_at', fe.ends_at, 'features', fe.features)), '[]'::jsonb)
  from public.free_events fe
  where fe.is_active and now() between fe.starts_at and fe.ends_at
    and (fe.course_id is null or exists (
          select 1 from public.student_courses sc
          where sc.student_id = auth.uid() and sc.course_id = fe.course_id));
$$;

-- ---------------------------------------------------------------------
-- 3. Choosing courses: one by default, more when the switch is on.
--    Also pays the signup bonus and the referral reward on the FIRST pick.
-- ---------------------------------------------------------------------
create or replace function public.enroll_course(p_course_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_multi boolean; v_first boolean; v_ref uuid; v_days int; v_cap int; v_cnt int;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  v_multi := coalesce((select value from public.settings where key = 'allow_multi_course'), 'false') = 'true';
  v_first := not exists (select 1 from public.student_courses where student_id = auth.uid());

  if not v_first and not v_multi then
    raise exception 'You can only register one course right now.';
  end if;
  if exists (select 1 from public.student_courses
             where student_id = auth.uid() and course_id = p_course_id) then
    raise exception 'You have already registered this course';
  end if;
  if not exists (select 1 from public.courses where id = p_course_id and is_published) then
    raise exception 'Course not available';
  end if;

  insert into public.student_courses (student_id, course_id) values (auth.uid(), p_course_id);
  if not v_first then return; end if;

  perform public.grant_free_days(auth.uid(),
    coalesce((select value::int from public.settings where key = 'signup_bonus_days'), 0),
    'signup bonus');

  select referred_by into v_ref from public.profiles where id = auth.uid();
  if v_ref is not null and v_ref <> auth.uid() then
    v_days := coalesce((select value::int from public.settings where key = 'referral_reward_days'), 7);
    v_cap  := coalesce((select value::int from public.settings where key = 'referral_monthly_cap'), 10);
    select count(*) into v_cnt from public.referrals
     where referrer_id = v_ref and reward_days > 0 and created_at > now() - interval '30 days';
    if v_cnt >= v_cap then v_days := 0; end if;
    insert into public.referrals (referrer_id, referred_id, reward_days)
    values (v_ref, auth.uid(), v_days) on conflict (referred_id) do nothing;
    if found then
      perform public.grant_free_days(v_ref, v_days, 'referral', auth.uid()::text);
    end if;
  end if;
end;
$$;

-- payments: closed until you switch them on; one-course rule respected
create or replace function public.create_payment(p_course_ids bigint[], p_months int default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ids bigint[]; v_n int; v_amount bigint; v_ref text; v_email text; v_multi boolean;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if coalesce((select value from public.settings where key = 'payments_enabled'), 'false') <> 'true' then
    raise exception 'Subscriptions are not open yet';
  end if;
  if p_months not between 1 and 12 then raise exception 'Choose 1 to 12 months'; end if;

  select array_agg(distinct x) into v_ids from unnest(coalesce(p_course_ids, '{}')) x;
  select count(*), coalesce(sum(monthly_price), 0) into v_n, v_amount
    from public.courses where id = any(v_ids) and is_published;
  if v_ids is null or v_n <> array_length(v_ids, 1) then
    raise exception 'One of the selected courses is not available';
  end if;

  v_multi := coalesce((select value from public.settings where key = 'allow_multi_course'), 'false') = 'true';
  if not v_multi and exists (
       select 1 from unnest(v_ids) x
       where x not in (select course_id from public.student_courses where student_id = auth.uid())) then
    raise exception 'You can only subscribe to the course you registered';
  end if;
  if v_amount <= 0 then raise exception 'A price has not been set for these courses yet'; end if;

  v_amount := v_amount * p_months * 100;
  v_ref := 'JP' || substr(md5(random()::text || clock_timestamp()::text || auth.uid()::text), 1, 18);
  select email into v_email from public.profiles where id = auth.uid();
  insert into public.payments (student_id, reference, amount_kobo, months, course_ids)
  values (auth.uid(), v_ref, v_amount, p_months, v_ids);
  return jsonb_build_object('reference', v_ref, 'amount_kobo', v_amount, 'email', v_email);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Redeem codes
--    One code can be shared (max_claims people) or you can generate many
--    single-use codes. Each student can claim a code once.
-- ---------------------------------------------------------------------
create table if not exists public.promo_codes (
  id bigint generated always as identity primary key,
  code text not null unique,
  days int not null check (days > 0),
  course_id bigint references public.courses(id) on delete set null, -- null = student's first course
  max_claims int,            -- null = unlimited
  expires_at timestamptz,    -- null = never
  note text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.promo_claims (
  id bigint generated always as identity primary key,
  code_id bigint not null references public.promo_codes(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  claimed_at timestamptz not null default now(),
  unique (code_id, student_id)
);
alter table public.promo_codes  enable row level security;
alter table public.promo_claims enable row level security;
drop policy if exists "Staff manage codes"  on public.promo_codes;
drop policy if exists "Read own claims"     on public.promo_claims;
drop policy if exists "Staff manage claims" on public.promo_claims;
create policy "Staff manage codes" on public.promo_codes for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());
create policy "Read own claims" on public.promo_claims for select to authenticated
  using (student_id = auth.uid() or public.is_academy_staff());
create policy "Staff manage claims" on public.promo_claims for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

create or replace function public.generate_codes(
  p_count int, p_custom text, p_prefix text, p_days int, p_course bigint,
  p_max int, p_expires timestamptz, p_note text)
returns text[] language plpgsql security definer set search_path = public as $$
declare v_out text[] := '{}'; c text; i int;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  if coalesce(p_days, 0) <= 0 then raise exception 'Days must be more than 0'; end if;
  if coalesce(trim(p_custom), '') <> '' then
    c := upper(regexp_replace(trim(p_custom), '\s+', '', 'g'));
    insert into public.promo_codes (code, days, course_id, max_claims, expires_at, note)
    values (c, p_days, p_course, p_max, p_expires, p_note);
    return array[c];
  end if;
  if p_count < 1 or p_count > 200 then raise exception 'Make 1 to 200 codes at a time'; end if;
  for i in 1..p_count loop
    c := upper(regexp_replace(coalesce(p_prefix, ''), '\s+', '', 'g'))
         || upper(substr(md5(random()::text || clock_timestamp()::text || i::text), 1, 8));
    insert into public.promo_codes (code, days, course_id, max_claims, expires_at, note)
    values (c, p_days, p_course, p_max, p_expires, p_note);
    v_out := v_out || c;
  end loop;
  return v_out;
end;
$$;

-- Skipped once 010 has upgraded redeem_code, so this file is safe on a database that already has it.
do $wrap$ begin
  if to_regprocedure('public._redeem_inner(text)') is null then
    execute $f$
create or replace function public.redeem_code(p_code text)
returns int language plpgsql security definer set search_path = public as $$
declare pc public.promo_codes%rowtype; v_uid uuid := auth.uid(); n int;
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;
  select * into pc from public.promo_codes
   where code = upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g')) for update;
  if not found or not pc.is_active or (pc.expires_at is not null and pc.expires_at < now()) then
    raise exception 'This code is not valid or has expired';
  end if;
  if exists (select 1 from public.promo_claims where code_id = pc.id and student_id = v_uid) then
    raise exception 'You have already used this code';
  end if;
  select count(*) into n from public.promo_claims where code_id = pc.id;
  if pc.max_claims is not null and n >= pc.max_claims then
    raise exception 'This code has reached its limit';
  end if;

  if pc.course_id is not null then
    insert into public.student_courses (student_id, course_id, access_until)
    values (v_uid, pc.course_id, now() + make_interval(days => pc.days))
    on conflict (student_id, course_id) do update
      set access_until = greatest(coalesce(public.student_courses.access_until, now()), now())
                         + make_interval(days => pc.days);
    insert into public.free_day_ledger (student_id, days, reason, ref)
    values (v_uid, pc.days, 'code', pc.code);
  else
    if not exists (select 1 from public.student_courses where student_id = v_uid) then
      raise exception 'Choose a course first, then enter your code';
    end if;
    perform public.grant_free_days(v_uid, pc.days, 'code', pc.code);
  end if;

  insert into public.promo_claims (code_id, student_id) values (pc.id, v_uid);
  return pc.days;
end;
$$;
    $f$;
  end if;
end $wrap$;

-- ---------------------------------------------------------------------
-- 5. Permissions
-- ---------------------------------------------------------------------
revoke execute on function public.my_free_events()                    from public, anon;
revoke execute on function public.generate_codes(int, text, text, int, bigint, int, timestamptz, text) from public, anon;
revoke execute on function public.redeem_code(text)                   from public, anon;
revoke execute on function public.enroll_course(bigint)               from public, anon;
revoke execute on function public.create_payment(bigint[], int)       from public, anon;
grant execute on function public.my_free_events()                     to authenticated;
grant execute on function public.generate_codes(int, text, text, int, bigint, int, timestamptz, text) to authenticated;
grant execute on function public.redeem_code(text)                    to authenticated;
grant execute on function public.enroll_course(bigint)                to authenticated;
grant execute on function public.create_payment(bigint[], int)        to authenticated;
