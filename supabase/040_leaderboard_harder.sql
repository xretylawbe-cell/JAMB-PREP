-- Qorevia JAMB Prep - Migration 040: harder points, levels, longer list. Run after 039. Safe to re-run.
-- Clears saved winners, which were counted under the old rules.
delete from public.leaderboard_winners;
create or replace function public._xp_between(p_from timestamptz, p_to timestamptz)
returns table(student_id uuid, xp int) language sql stable security definer set search_path = public as $$
  select x.sid, sum(x.pts)::int from (
    -- each question counts once, however often it is repeated
    select distinct a.student_id as sid, ea.question_id as ref, 'q' as k, 1 as pts
      from public.exam_answers ea join public.exam_attempts a on a.id = ea.attempt_id
     where a.status = 'submitted' and ea.is_correct and a.submitted_at >= p_from and a.submitted_at < p_to
    union all
    select sid, ref, 'l', 5 from (
      select lp.student_id as sid, lp.lesson_id as ref, row_number() over (
               partition by lp.student_id, (lp.updated_at at time zone 'Africa/Lagos')::date order by lp.lesson_id) as n
        from public.lesson_progress lp join public.lessons l on l.id = lp.lesson_id and l.is_published
       where lp.completed and lp.updated_at >= p_from and lp.updated_at < p_to) z where n <= 3
    union all
    select distinct a.student_id, extract(epoch from date_trunc('day', a.submitted_at at time zone 'Africa/Lagos'))::bigint, 'd', 5
      from public.exam_attempts a
     where a.mode = 'daily' and a.status = 'submitted' and a.total_questions > 0 and a.score >= 0.7 * a.total_questions
       and a.submitted_at >= p_from and a.submitted_at < p_to
  ) x join public.profiles p on p.id = x.sid and p.role = 'student' group by x.sid;
$$;
create or replace function public.leaderboard_period(p_period text default 'week')
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_start timestamp; v_prev timestamp; v_step interval; v_res jsonb; v_year timestamptz := date_trunc('year', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
begin
  if v_uid is null then raise exception 'Please sign in first'; end if;
  if p_period not in ('week','month','year') then raise exception 'Unknown period'; end if;
  v_step := ('1 ' || p_period)::interval;
  v_start := date_trunc(p_period, now() at time zone 'Africa/Lagos');
  v_prev := v_start - v_step;
  -- save the last finished period the first time anyone opens the board after it ends
  if not exists (select 1 from public.leaderboard_winners where period = p_period and period_start = v_prev::date) then
    insert into public.leaderboard_winners
    select p_period, v_prev::date, r.rk, r.student_id, r.xp from (
      select x.student_id, x.xp, rank() over (order by x.xp desc)::int as rk
      from public._xp_between(v_prev at time zone 'Africa/Lagos', v_start at time zone 'Africa/Lagos') x
      join public.profiles p on p.id = x.student_id where not p.leaderboard_opt_out) r
    where r.rk <= 3 on conflict do nothing;
  end if;
  with yr as (select * from public._xp_between(v_year, 'infinity')),
  ranked as (
    select x.student_id as id, p.full_name, p.leaderboard_opt_out as hide, x.xp,
           rank() over (order by x.xp desc) as rk
    from public._xp_between(v_start at time zone 'Africa/Lagos', 'infinity') x
    join public.profiles p on p.id = x.student_id)
  select jsonb_build_object(
    'top', (select coalesce(jsonb_agg(jsonb_build_object('rank', t.rk, 'name', public._short_name(t.full_name),
              'xp', t.xp, 'me', t.id = v_uid, 'level', coalesce((select yr.xp from yr where yr.student_id = t.id), 0)) order by t.rk, t.full_name), '[]')
            from (select * from ranked where not hide order by rk, full_name limit 200) t),
    'me', (select jsonb_build_object('rank', rk, 'xp', xp) from ranked where id = v_uid),
    'my_level', coalesce((select xp from yr where student_id = v_uid), 0),
    'top_xp', (select coalesce(max(xp), 0) from ranked),
    'winners', (select coalesce(jsonb_agg(jsonb_build_object('start', w.period_start, 'rank', w.rank,
                  'name', public._short_name(p.full_name), 'xp', w.xp) order by w.period_start desc, w.rank), '[]')
                from public.leaderboard_winners w join public.profiles p on p.id = w.student_id
                where w.period = p_period and not p.leaderboard_opt_out
                  and w.period_start >= (v_start - v_step * 4)::date))
  into v_res;
  return v_res;
end $$;
revoke execute on function public.leaderboard_period(text) from public, anon;
grant execute on function public.leaderboard_period(text) to authenticated;
