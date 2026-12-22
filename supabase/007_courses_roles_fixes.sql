-- =====================================================================
-- JAMB Prep Academy - Migration 007
-- 1) Ready-made Nigerian courses with their JAMB subject combinations
--    (you only set prices)
-- 2) Roles with permissions (give access to whoever you like)
-- 3) Classroom fix: everyone sees raised hands and reaction pops
-- Run AFTER 006. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Courses: subjects are now part of the course, not something you pick
-- ---------------------------------------------------------------------
alter table public.courses add column if not exists category text;

do $$
declare
  r record; s record; v_ids jsonb := '{}'; v_names jsonb := '{}'; sid bigint; cid bigint;
  sub text; n int := 0; subj_names text;
begin
  -- the subjects (matched by short name or by name, so nothing is duplicated)
  for s in select * from (values
    ('use-of-english','Use of English'),('mathematics','Mathematics'),('physics','Physics'),
    ('chemistry','Chemistry'),('biology','Biology'),('agricultural-science','Agricultural Science'),
    ('economics','Economics'),('government','Government'),('literature-in-english','Literature in English'),
    ('crs','Christian Religious Studies'),('irs','Islamic Religious Studies'),('commerce','Commerce'),
    ('geography','Geography'),('history','History'),('fine-art','Fine Art'),('music','Music')
  ) as t(slug, name) loop
    select id into sid from public.subjects
     where slug = s.slug or lower(name) = lower(s.name) order by (slug = s.slug) desc limit 1;
    if sid is null then
      insert into public.subjects (name, slug, sort_order, is_published)
      values (s.name, s.slug, 50, true) returning id into sid;
    end if;
    v_ids := v_ids || jsonb_build_object(s.slug, sid);
    v_names := v_names || jsonb_build_object(s.slug, s.name);
  end loop;

  -- the courses and their three subjects (Use of English is added to all)
  for r in select * from (values
    ('Medicine and Surgery','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Pharmacy','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Nursing Science','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Medical Laboratory Science','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Dentistry','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Physiotherapy','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Radiography','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Veterinary Medicine','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Anatomy','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Physiology','Medical and Health Sciences','{biology,chemistry,physics}'),
    ('Biochemistry','Sciences','{chemistry,biology,physics}'),
    ('Microbiology','Sciences','{biology,chemistry,physics}'),
    ('Biology','Sciences','{biology,chemistry,physics}'),
    ('Chemistry','Sciences','{chemistry,physics,mathematics}'),
    ('Physics','Sciences','{physics,mathematics,chemistry}'),
    ('Mathematics','Sciences','{mathematics,physics,chemistry}'),
    ('Geology','Sciences','{chemistry,physics,mathematics}'),
    ('Computer Science','Computing','{mathematics,physics,chemistry}'),
    ('Software Engineering','Computing','{mathematics,physics,chemistry}'),
    ('Cyber Security','Computing','{mathematics,physics,chemistry}'),
    ('Information Technology','Computing','{mathematics,physics,chemistry}'),
    ('Civil Engineering','Engineering','{mathematics,physics,chemistry}'),
    ('Mechanical Engineering','Engineering','{mathematics,physics,chemistry}'),
    ('Electrical and Electronics Engineering','Engineering','{mathematics,physics,chemistry}'),
    ('Chemical Engineering','Engineering','{mathematics,physics,chemistry}'),
    ('Petroleum Engineering','Engineering','{mathematics,physics,chemistry}'),
    ('Computer Engineering','Engineering','{mathematics,physics,chemistry}'),
    ('Architecture','Engineering','{mathematics,physics,chemistry}'),
    ('Agricultural Science','Agriculture','{chemistry,biology,agricultural-science}'),
    ('Food Science and Technology','Agriculture','{chemistry,biology,physics}'),
    ('Accounting','Management and Social Sciences','{mathematics,economics,commerce}'),
    ('Banking and Finance','Management and Social Sciences','{mathematics,economics,commerce}'),
    ('Marketing','Management and Social Sciences','{mathematics,economics,commerce}'),
    ('Business Administration','Management and Social Sciences','{mathematics,economics,government}'),
    ('Economics','Management and Social Sciences','{mathematics,economics,government}'),
    ('Public Administration','Management and Social Sciences','{government,economics,crs}'),
    ('Political Science','Management and Social Sciences','{government,history,economics}'),
    ('Sociology','Management and Social Sciences','{government,economics,literature-in-english}'),
    ('Psychology','Management and Social Sciences','{government,economics,literature-in-english}'),
    ('Geography','Management and Social Sciences','{geography,mathematics,economics}'),
    ('Mass Communication','Arts and Humanities','{literature-in-english,government,economics}'),
    ('Law','Arts and Humanities','{literature-in-english,government,crs}'),
    ('English and Literary Studies','Arts and Humanities','{literature-in-english,government,crs}'),
    ('History and International Studies','Arts and Humanities','{government,history,literature-in-english}'),
    ('Philosophy','Arts and Humanities','{literature-in-english,government,crs}'),
    ('Theatre Arts','Arts and Humanities','{literature-in-english,government,crs}'),
    ('Christian Religious Studies','Arts and Humanities','{crs,literature-in-english,government}'),
    ('Islamic Studies','Arts and Humanities','{irs,literature-in-english,government}'),
    ('Fine and Applied Arts','Arts and Humanities','{fine-art,literature-in-english,government}'),
    ('Music','Arts and Humanities','{music,literature-in-english,government}')
  ) as t(name, category, subs) loop
    n := n + 1;
    select string_agg(v_names ->> x, ', ') into subj_names
      from unnest(array['use-of-english'] || r.subs::text[]) as x;
    insert into public.courses (name, slug, description, category, monthly_price, sort_order, is_published)
    values (r.name, regexp_replace(lower(r.name), '[^a-z0-9]+', '-', 'g'),
            subj_names, r.category, 0, 100 + n, true)
    on conflict (slug) do update set category = excluded.category, description = excluded.description
    returning id into cid;
    foreach sub in array array['use-of-english'] || r.subs::text[] loop
      insert into public.course_subjects (course_id, subject_id)
      values (cid, (v_ids ->> sub)::bigint) on conflict do nothing;
    end loop;
  end loop;

  -- the three placeholder courses from migration 002 are no longer needed
  update public.courses set is_published = false
   where slug in ('science','arts','commercial')
     and not exists (select 1 from public.student_courses sc where sc.course_id = courses.id);
end $$;

-- ---------------------------------------------------------------------
-- 2. Roles and permissions
--    admin   = everything
--    teacher = lessons, questions and live classes, plus any extra
--              permissions you tick: courses, promos, tasks, payments, staff
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists permissions text[] not null default '{}',
  add column if not exists bio text;
grant update (full_name, phone, bio) on public.profiles to authenticated;

create or replace function public.has_perm(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid()
                    and (role = 'admin' or (role = 'teacher' and p = any (permissions))));
$$;
create or replace function public.has_any_perm()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                  where id = auth.uid()
                    and (role = 'admin' or (role = 'teacher' and cardinality(permissions) > 0)));
$$;

create or replace function public.set_staff(p_email text, p_role text, p_perms text[])
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if not public.has_perm('staff') then raise exception 'You do not have access to manage the team'; end if;
  if p_role not in ('student','teacher','admin') then raise exception 'Role must be student, teacher or admin'; end if;
  if not (coalesce(p_perms, '{}') <@ array['courses','promos','tasks','payments','staff']) then
    raise exception 'Unknown permission';
  end if;
  select id into v_id from public.profiles where lower(email) = lower(trim(p_email));
  if v_id is null then raise exception 'No account with that email. They must sign up first.'; end if;
  if v_id = auth.uid() and p_role <> 'admin' then
    raise exception 'You cannot remove your own admin access';
  end if;
  update public.profiles
     set role = p_role,
         permissions = case when p_role = 'teacher' then coalesce(p_perms, '{}') else '{}' end
   where id = v_id;
end;
$$;

create or replace function public.list_staff()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('staff') then raise exception 'You do not have access to manage the team'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
            'id', id, 'name', full_name, 'email', email, 'role', role, 'permissions', permissions)
            order by role, full_name), '[]'::jsonb)
          from public.profiles where role in ('admin','teacher'));
end;
$$;

-- sensitive areas now need the matching permission
do $$
declare x record;
begin
  for x in select * from (values
    ('courses','Staff manage courses','courses'),
    ('course_subjects','Staff manage course subjects','courses'),
    ('settings','Staff manage settings','promos'),
    ('free_events','Staff manage free events','promos'),
    ('promo_codes','Staff manage codes','promos'),
    ('promo_claims','Staff manage claims','promos'),
    ('student_courses','Staff manage course enrollments','promos'),
    ('tasks','Staff manage tasks','tasks'),
    ('task_submissions','Staff manage task submissions','tasks')
  ) as t(tbl, pol, perm) loop
    execute format('drop policy if exists %I on public.%I', x.pol, x.tbl);
    execute format('create policy %I on public.%I for all to authenticated
                    using (public.has_perm(%L)) with check (public.has_perm(%L))',
                   x.pol, x.tbl, x.perm, x.perm);
  end loop;
end $$;

drop policy if exists "Read own payments" on public.payments;
create policy "Read own payments" on public.payments for select to authenticated
  using (student_id = auth.uid() or public.has_perm('payments'));
drop policy if exists "Read own profile or staff" on public.profiles;
create policy "Read own profile or staff" on public.profiles for select to authenticated
  using (id = auth.uid() or public.has_any_perm());

do $$
declare d text;
begin
  d := pg_get_functiondef('public.admin_grant_days(uuid,bigint,int)'::regprocedure);
  execute replace(d, 'public.is_academy_staff()', 'public.has_perm(''promos'')');
  d := pg_get_functiondef('public.generate_codes(int,text,text,int,bigint,int,timestamptz,text)'::regprocedure);
  execute replace(d, 'public.is_academy_staff()', 'public.has_perm(''promos'')');
  d := pg_get_functiondef('public.review_task(bigint,boolean,text)'::regprocedure);
  execute replace(d, 'public.is_academy_staff()', 'public.has_perm(''tasks'')');
end $$;

revoke execute on function public.set_staff(text, text, text[]) from public, anon;
revoke execute on function public.list_staff()                  from public, anon;
grant  execute on function public.set_staff(text, text, text[]) to authenticated;
grant  execute on function public.list_staff()                  to authenticated;

-- ---------------------------------------------------------------------
-- 3. Classroom: everyone sees raised hands, and every reaction (including
--    the hand) reaches every screen even if live updates are slow
-- ---------------------------------------------------------------------
do $$
declare d text;
begin
  d := pg_get_functiondef('public.class_feed(bigint)'::regprocedure);
  d := replace(d, 'case when v_staff then (', 'case when true then (');
  d := replace(d, '''hand'', exists',
    '''reactions'', (select coalesce(jsonb_agg(jsonb_build_object(''id'', r.id, ''emoji'', r.emoji, ''by'', r.student_id)), ''[]''::jsonb) from public.class_reactions r where r.session_id = p_session and r.created_at > now() - interval ''8 seconds''), ''hand'', exists');
  execute d;
  d := pg_get_functiondef('public.toggle_hand(bigint)'::regprocedure);
  d := replace(d, 'insert into public.class_hands (session_id, student_id) values (p_session, auth.uid());',
    'insert into public.class_hands (session_id, student_id) values (p_session, auth.uid()); insert into public.class_reactions (session_id, student_id, emoji) values (p_session, auth.uid(), ''✋'');');
  execute d;
end $$;
