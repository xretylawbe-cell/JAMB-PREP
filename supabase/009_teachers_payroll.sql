-- =====================================================================
-- JAMB Prep Academy - Migration 009: teacher dashboard and payroll
-- Run AFTER 008. Safe to re-run.
--   * assign subjects to teachers
--   * set each teacher's monthly salary and extra pay per class held
--   * calculate and track monthly payroll
--   * one call that feeds the teacher's own dashboard
-- ---------------------------------------------------------------------

create table if not exists public.teacher_subjects (
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  subject_id bigint not null references public.subjects(id) on delete cascade,
  primary key (teacher_id, subject_id)
);
create table if not exists public.teacher_pay (
  teacher_id uuid primary key references public.profiles(id) on delete cascade,
  monthly_salary int not null default 0,      -- Naira
  per_class_rate int not null default 0,      -- Naira for each class held
  notes text
);
create table if not exists public.payroll (
  id bigint generated always as identity primary key,
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  amount int not null,
  classes int not null default 0,
  status text not null default 'pending' check (status in ('pending','paid')),
  paid_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  unique (teacher_id, period)
);

do $$
declare x record;
begin
  for x in select * from (values
    ('teacher_subjects','teacher_id','staff'),
    ('teacher_pay','teacher_id','staff'),
    ('payroll','teacher_id','payments')) as t(tbl, col, perm) loop
    execute format('alter table public.%I enable row level security', x.tbl);
    execute format('drop policy if exists "Read own" on public.%I', x.tbl);
    execute format('drop policy if exists "Manage" on public.%I', x.tbl);
    execute format('create policy "Read own" on public.%I for select to authenticated
                    using (%I = auth.uid() or public.has_perm(%L))', x.tbl, x.col, x.perm);
    execute format('create policy "Manage" on public.%I for all to authenticated
                    using (public.has_perm(%L)) with check (public.has_perm(%L))', x.tbl, x.perm, x.perm);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- The teacher's own dashboard
-- ---------------------------------------------------------------------
create or replace function public.my_teacher_summary()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v uuid := auth.uid(); v_start timestamptz := date_trunc('month', now());
  v_m int; v_t int; v_sal int; v_rate int;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  select count(*) filter (where starts_at >= v_start and starts_at <= now()),
         count(*) filter (where starts_at <= now())
    into v_m, v_t from public.class_sessions where teacher_id = v and is_published;
  select coalesce(max(monthly_salary), 0), coalesce(max(per_class_rate), 0)
    into v_sal, v_rate from public.teacher_pay where teacher_id = v;
  return jsonb_build_object(
    'subjects', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name), '[]'::jsonb)
                 from public.teacher_subjects ts join public.subjects s on s.id = ts.subject_id
                 where ts.teacher_id = v),
    'courses', (select coalesce(jsonb_agg(distinct c.name), '[]'::jsonb)
                from public.teacher_subjects ts
                join public.course_subjects cs on cs.subject_id = ts.subject_id
                join public.courses c on c.id = cs.course_id where ts.teacher_id = v),
    'students_total', (select count(distinct sc.student_id) from public.teacher_subjects ts
                join public.course_subjects cs on cs.subject_id = ts.subject_id
                join public.student_courses sc on sc.course_id = cs.course_id where ts.teacher_id = v),
    'students_active', (select count(distinct sc.student_id) from public.teacher_subjects ts
                join public.course_subjects cs on cs.subject_id = ts.subject_id
                join public.student_courses sc on sc.course_id = cs.course_id
                where ts.teacher_id = v and sc.access_until > now()),
    'held_month', v_m, 'held_total', v_t,
    'monthly_salary', v_sal, 'per_class_rate', v_rate, 'estimate', v_sal + v_rate * v_m,
    'upcoming', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title,
                   'starts_at', u.starts_at, 'delivery', u.delivery, 'is_live', u.is_live)
                   order by u.starts_at), '[]'::jsonb)
                 from (select * from public.class_sessions
                       where teacher_id = v and (starts_at > now() or is_live)
                       order by starts_at limit 8) u),
    'payroll', (select coalesce(jsonb_agg(jsonb_build_object('period', p.period, 'amount', p.amount,
                   'classes', p.classes, 'status', p.status, 'paid_at', p.paid_at)
                   order by p.period desc), '[]'::jsonb)
                from (select * from public.payroll where teacher_id = v order by period desc limit 12) p));
end;
$$;

-- ---------------------------------------------------------------------
-- Admin: subjects and pay for a teacher
-- ---------------------------------------------------------------------
create or replace function public.teacher_admin(p_teacher uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('staff') then raise exception 'You do not have access to manage the team'; end if;
  return jsonb_build_object(
    'subject_ids', (select coalesce(jsonb_agg(subject_id), '[]'::jsonb) from public.teacher_subjects where teacher_id = p_teacher),
    'monthly_salary', coalesce((select monthly_salary from public.teacher_pay where teacher_id = p_teacher), 0),
    'per_class_rate', coalesce((select per_class_rate from public.teacher_pay where teacher_id = p_teacher), 0),
    'notes', (select notes from public.teacher_pay where teacher_id = p_teacher));
end;
$$;

create or replace function public.set_teacher(
  p_teacher uuid, p_subjects bigint[], p_salary int, p_rate int, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('staff') then raise exception 'You do not have access to manage the team'; end if;
  if not exists (select 1 from public.profiles where id = p_teacher and role in ('teacher','admin')) then
    raise exception 'That person is not on the team';
  end if;
  delete from public.teacher_subjects where teacher_id = p_teacher;
  insert into public.teacher_subjects (teacher_id, subject_id)
  select p_teacher, x from unnest(coalesce(p_subjects, '{}')) x on conflict do nothing;
  insert into public.teacher_pay (teacher_id, monthly_salary, per_class_rate, notes)
  values (p_teacher, greatest(coalesce(p_salary, 0), 0), greatest(coalesce(p_rate, 0), 0), nullif(trim(p_notes), ''))
  on conflict (teacher_id) do update
    set monthly_salary = excluded.monthly_salary, per_class_rate = excluded.per_class_rate, notes = excluded.notes;
end;
$$;

-- ---------------------------------------------------------------------
-- Payroll: calculate a month, list it, mark paid
-- ---------------------------------------------------------------------
create or replace function public.generate_payroll(p_period text)
returns int language plpgsql security definer set search_path = public as $$
declare v_from date; v_to date; r record; v_n int := 0; v_cls int;
begin
  if not public.has_perm('payments') then raise exception 'You do not have access to payroll'; end if;
  if p_period !~ '^\d{4}-\d{2}$' then raise exception 'Choose a month'; end if;
  v_from := (p_period || '-01')::date; v_to := (v_from + interval '1 month')::date;
  for r in select tp.* from public.teacher_pay tp
            join public.profiles p on p.id = tp.teacher_id and p.role in ('teacher','admin')
           where tp.monthly_salary > 0 or tp.per_class_rate > 0 loop
    select count(*) into v_cls from public.class_sessions
     where teacher_id = r.teacher_id and is_published
       and starts_at >= v_from and starts_at < v_to and starts_at <= now();
    insert into public.payroll (teacher_id, period, amount, classes)
    values (r.teacher_id, p_period, r.monthly_salary + r.per_class_rate * v_cls, v_cls)
    on conflict (teacher_id, period) do update
      set amount = excluded.amount, classes = excluded.classes
      where public.payroll.status = 'pending';          -- paid months are never changed
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

create or replace function public.list_payroll(p_period text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('payments') then raise exception 'You do not have access to payroll'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', y.id, 'name', p.full_name, 'email', p.email,
            'amount', y.amount, 'classes', y.classes, 'status', y.status, 'paid_at', y.paid_at, 'note', y.note)
            order by p.full_name), '[]'::jsonb)
          from public.payroll y join public.profiles p on p.id = y.teacher_id where y.period = p_period);
end;
$$;

create or replace function public.mark_payroll(p_id bigint, p_paid boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('payments') then raise exception 'You do not have access to payroll'; end if;
  update public.payroll
     set status = case when p_paid then 'paid' else 'pending' end,
         paid_at = case when p_paid then now() end,
         note = coalesce(p_note, note)
   where id = p_id;
end;
$$;

revoke execute on function public.my_teacher_summary()                       from public, anon;
revoke execute on function public.teacher_admin(uuid)                        from public, anon;
revoke execute on function public.set_teacher(uuid, bigint[], int, int, text) from public, anon;
revoke execute on function public.generate_payroll(text)                     from public, anon;
revoke execute on function public.list_payroll(text)                         from public, anon;
revoke execute on function public.mark_payroll(bigint, boolean, text)        from public, anon;
grant execute on function public.my_teacher_summary()                        to authenticated;
grant execute on function public.teacher_admin(uuid)                         to authenticated;
grant execute on function public.set_teacher(uuid, bigint[], int, int, text) to authenticated;
grant execute on function public.generate_payroll(text)                      to authenticated;
grant execute on function public.list_payroll(text)                          to authenticated;
grant execute on function public.mark_payroll(bigint, boolean, text)         to authenticated;
