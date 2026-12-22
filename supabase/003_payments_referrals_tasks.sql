-- =====================================================================
-- JAMB Prep Academy - Migration 003
-- Payments (Paystack), referrals, free days, tasks with proof uploads
-- Run AFTER 002. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Settings (staff-editable numbers)
-- ---------------------------------------------------------------------
create table if not exists public.settings (key text primary key, value text not null);
insert into public.settings (key, value) values
  ('referral_reward_days', '7'),    -- days the referrer earns per referred student
  ('referral_monthly_cap', '10')    -- max rewarded referrals per referrer per 30 days
on conflict (key) do nothing;
alter table public.settings enable row level security;
drop policy if exists "Read settings" on public.settings;
drop policy if exists "Staff manage settings" on public.settings;
create policy "Read settings" on public.settings for select to authenticated using (true);
create policy "Staff manage settings" on public.settings for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

-- ---------------------------------------------------------------------
-- 2. Profiles: referral code + who referred me. Lock which columns a
--    student can edit (role, referral_code, referred_by become read-only).
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists referral_code text unique
    default substr(md5(random()::text || clock_timestamp()::text), 1, 8),
  add column if not exists referred_by uuid references auth.users(id);

revoke update on public.profiles from authenticated;
grant  update (full_name, phone) on public.profiles to authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email, phone, role, referred_by)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    new.email,
    coalesce(new.raw_user_meta_data->>'phone', ''),
    'student',
    (select p.id from public.profiles p
      where p.referral_code = nullif(new.raw_user_meta_data->>'ref', '')
        and p.id <> new.id)
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Payments
-- ---------------------------------------------------------------------
create table if not exists public.payments (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  reference text not null unique,
  amount_kobo bigint not null,
  months int not null,
  course_ids bigint[] not null,
  status text not null default 'pending' check (status in ('pending','success','failed')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
alter table public.payments enable row level security;
drop policy if exists "Read own payments" on public.payments;
create policy "Read own payments" on public.payments for select to authenticated
  using (student_id = auth.uid() or public.is_academy_staff());

-- Price is computed on the server from course prices, never from the browser.
create or replace function public.create_payment(p_course_ids bigint[], p_months int default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_ids bigint[]; v_n int; v_amount bigint; v_ref text; v_email text;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if p_months not between 1 and 12 then raise exception 'Choose 1 to 12 months'; end if;

  select array_agg(distinct x) into v_ids from unnest(coalesce(p_course_ids, '{}')) x;
  select count(*), coalesce(sum(monthly_price), 0) into v_n, v_amount
    from public.courses where id = any(v_ids) and is_published;
  if v_ids is null or v_n <> array_length(v_ids, 1) then
    raise exception 'One of the selected courses is not available';
  end if;
  if v_amount <= 0 then raise exception 'A price has not been set for these courses yet'; end if;

  v_amount := v_amount * p_months * 100;   -- Naira to kobo
  v_ref := 'JP' || substr(md5(random()::text || clock_timestamp()::text || auth.uid()::text), 1, 18);
  select email into v_email from public.profiles where id = auth.uid();

  insert into public.payments (student_id, reference, amount_kobo, months, course_ids)
  values (auth.uid(), v_ref, v_amount, p_months, v_ids);

  return jsonb_build_object('reference', v_ref, 'amount_kobo', v_amount, 'email', v_email);
end;
$$;

-- Called ONLY by the Edge Function (service role) after Paystack confirms.
-- Idempotent: running it twice for one reference does nothing the second time.
create or replace function public.apply_payment(p_reference text)
returns void language plpgsql security definer set search_path = public as $$
declare p public.payments%rowtype; cid bigint;
begin
  select * into p from public.payments where reference = p_reference for update;
  if not found then raise exception 'Unknown payment'; end if;
  if p.status = 'success' then return; end if;

  update public.payments set status = 'success', paid_at = now() where id = p.id;

  foreach cid in array p.course_ids loop
    insert into public.student_courses (student_id, course_id, access_until)
    values (p.student_id, cid, now() + make_interval(days => 30 * p.months))
    on conflict (student_id, course_id) do update
      set access_until = greatest(coalesce(public.student_courses.access_until, now()), now())
                         + make_interval(days => 30 * p.months);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Free days ledger + internal grant helper
--    Free days extend the student's FIRST (primary) course.
-- ---------------------------------------------------------------------
create table if not exists public.free_day_ledger (
  id bigint generated always as identity primary key,
  student_id uuid not null references public.profiles(id) on delete cascade,
  days int not null,
  reason text not null,
  ref text,
  created_at timestamptz not null default now()
);
alter table public.free_day_ledger enable row level security;
drop policy if exists "Read own free days" on public.free_day_ledger;
create policy "Read own free days" on public.free_day_ledger for select to authenticated
  using (student_id = auth.uid() or public.is_academy_staff());

create or replace function public.grant_free_days(
  p_student uuid, p_days int, p_reason text, p_ref text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if p_days <= 0 then return; end if;
  select id into v_id from public.student_courses
   where student_id = p_student order by created_at limit 1;
  if v_id is null then return; end if;   -- nothing to extend yet
  update public.student_courses
     set access_until = greatest(coalesce(access_until, now()), now()) + make_interval(days => p_days)
   where id = v_id;
  insert into public.free_day_ledger (student_id, days, reason, ref)
  values (p_student, p_days, p_reason, p_ref);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Referrals: the reward is paid when the referred student PICKS A COURSE
-- ---------------------------------------------------------------------
create table if not exists public.referrals (
  id bigint generated always as identity primary key,
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referred_id uuid not null unique references public.profiles(id) on delete cascade,
  reward_days int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.referrals enable row level security;
drop policy if exists "Read own referrals" on public.referrals;
create policy "Read own referrals" on public.referrals for select to authenticated
  using (referrer_id = auth.uid() or public.is_academy_staff());

create or replace function public.enroll_course(p_course_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_ref uuid; v_days int; v_cap int; v_cnt int;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if exists (select 1 from public.student_courses where student_id = auth.uid()) then
    raise exception 'You have already chosen a course. Add extra courses from the Subscribe page.';
  end if;
  if not exists (select 1 from public.courses where id = p_course_id and is_published) then
    raise exception 'Course not available';
  end if;
  insert into public.student_courses (student_id, course_id) values (auth.uid(), p_course_id);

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

-- ---------------------------------------------------------------------
-- 6. Tasks (social media and others) with manual verification
-- ---------------------------------------------------------------------
create table if not exists public.tasks (
  id bigint generated always as identity primary key,
  title text not null,
  platform text,
  instructions text,
  reward_days int not null default 3,
  requires_proof boolean not null default true,
  max_per_student int not null default 1,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.task_submissions (
  id bigint generated always as identity primary key,
  task_id bigint not null references public.tasks(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  proof_url text,            -- path inside the private 'task-proofs' bucket
  proof_text text,           -- phone number / handle / link the student gives
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  review_note text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.tasks            enable row level security;
alter table public.task_submissions enable row level security;
drop policy if exists "Read active tasks"       on public.tasks;
drop policy if exists "Staff manage tasks"      on public.tasks;
drop policy if exists "Read own task submissions" on public.task_submissions;
drop policy if exists "Staff manage task submissions" on public.task_submissions;
create policy "Read active tasks" on public.tasks for select to authenticated
  using (is_active or public.is_academy_staff());
create policy "Staff manage tasks" on public.tasks for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());
create policy "Read own task submissions" on public.task_submissions for select to authenticated
  using (student_id = auth.uid() or public.is_academy_staff());
create policy "Staff manage task submissions" on public.task_submissions for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

create or replace function public.submit_task(p_task bigint, p_path text, p_text text)
returns void language plpgsql security definer set search_path = public as $$
declare t public.tasks%rowtype; n int;
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  select * into t from public.tasks where id = p_task and is_active;
  if not found then raise exception 'This task is not available'; end if;
  select count(*) into n from public.task_submissions
   where task_id = p_task and student_id = auth.uid() and status <> 'rejected';
  if n >= t.max_per_student then raise exception 'You have already submitted this task'; end if;
  if t.requires_proof and coalesce(p_path, '') = '' and coalesce(trim(p_text), '') = '' then
    raise exception 'Add your proof first';
  end if;
  if coalesce(p_path, '') <> '' and split_part(p_path, '/', 1) <> auth.uid()::text then
    raise exception 'Invalid proof file';
  end if;
  insert into public.task_submissions (task_id, student_id, proof_url, proof_text)
  values (p_task, auth.uid(), nullif(p_path, ''), nullif(trim(p_text), ''));
end;
$$;

create or replace function public.review_task(p_submission bigint, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare s public.task_submissions%rowtype; v_days int;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  select * into s from public.task_submissions where id = p_submission for update;
  if not found then raise exception 'Submission not found'; end if;
  if s.status <> 'pending' then raise exception 'Already reviewed'; end if;
  update public.task_submissions
     set status = case when p_approve then 'approved' else 'rejected' end,
         review_note = p_note, reviewed_by = auth.uid(), reviewed_at = now()
   where id = s.id;
  if p_approve then
    select reward_days into v_days from public.tasks where id = s.task_id;
    perform public.grant_free_days(s.student_id, v_days, 'task', s.task_id::text);
  end if;
end;
$$;

-- private bucket for proof screenshots: students write only to their own folder
insert into storage.buckets (id, name, public) values ('task-proofs', 'task-proofs', false)
on conflict (id) do nothing;
drop policy if exists "proofs upload own" on storage.objects;
drop policy if exists "proofs read own or staff" on storage.objects;
create policy "proofs upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'task-proofs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "proofs read own or staff" on storage.objects for select to authenticated
  using (bucket_id = 'task-proofs'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_academy_staff()));

-- ---------------------------------------------------------------------
-- 7. Function permissions
-- ---------------------------------------------------------------------
revoke execute on function public.create_payment(bigint[], int)               from public, anon;
revoke execute on function public.apply_payment(text)                         from public, anon, authenticated;
revoke execute on function public.grant_free_days(uuid, int, text, text)      from public, anon, authenticated;
revoke execute on function public.enroll_course(bigint)                       from public, anon;
revoke execute on function public.submit_task(bigint, text, text)             from public, anon;
revoke execute on function public.review_task(bigint, boolean, text)          from public, anon;

grant execute on function public.create_payment(bigint[], int)                to authenticated;
grant execute on function public.apply_payment(text)                          to service_role;
grant execute on function public.enroll_course(bigint)                        to authenticated;
grant execute on function public.submit_task(bigint, text, text)              to authenticated;
grant execute on function public.review_task(bigint, boolean, text)           to authenticated;
