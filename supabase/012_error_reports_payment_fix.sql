-- =====================================================================
-- JAMB Prep Academy - Migration 012
-- 1) Problem reports: the app quietly reports errors; only admins can read them
-- 2) Payments: let an admin confirm a stuck payment by hand
-- Run AFTER 011. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Problem reports (nobody can read this table directly; admins use list_errors)
-- ---------------------------------------------------------------------
create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  page text,
  message text,
  ua text,
  created_at timestamptz not null default now()
);
create index if not exists app_errors_idx on public.app_errors (created_at desc);
alter table public.app_errors enable row level security;   -- no policies on purpose

create or replace function public.log_error(p_page text, p_message text, p_ua text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then return; end if;
  -- at most 20 reports per person per hour, so a broken page cannot flood the table
  if (select count(*) from public.app_errors
       where user_id = v_uid and created_at > now() - interval '1 hour') >= 20 then return; end if;
  insert into public.app_errors (user_id, page, message, ua)
  values (v_uid, left(coalesce(p_page, ''), 60), left(coalesce(p_message, ''), 500), left(coalesce(p_ua, ''), 200));
  if random() < 0.02 then
    delete from public.app_errors where created_at < now() - interval '30 days';
  end if;
end;
$$;

create or replace function public.list_errors()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_perm('staff') then raise exception 'Only admins can see problem reports'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'page', e.page, 'message', e.message,
            'ua', e.ua, 'created_at', e.created_at, 'who', coalesce(p.full_name, p.email))
            order by e.created_at desc), '[]'::jsonb)
          from (select * from public.app_errors order by created_at desc limit 60) e
          left join public.profiles p on p.id = e.user_id);
end;
$$;

create or replace function public.clear_errors()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_perm('staff') then raise exception 'Only admins can clear problem reports'; end if;
  delete from public.app_errors where id > 0;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Admin: confirm a payment by hand (after checking it in your Paystack dashboard)
--    Adds the paid months to the student's course, exactly like the automatic check.
-- ---------------------------------------------------------------------
create or replace function public.admin_confirm_payment(p_payment bigint)
returns void language plpgsql security definer set search_path = public as $$
declare v_ref text;
begin
  if not public.has_perm('payments') then raise exception 'You do not have access to payments'; end if;
  select reference into v_ref from public.payments where id = p_payment;
  if v_ref is null then raise exception 'Payment not found'; end if;
  perform public.apply_payment(v_ref);
end;
$$;

revoke execute on function public.log_error(text, text, text)   from public, anon;
revoke execute on function public.list_errors()                 from public, anon;
revoke execute on function public.clear_errors()                from public, anon;
revoke execute on function public.admin_confirm_payment(bigint) from public, anon;
grant  execute on function public.log_error(text, text, text)   to authenticated;
grant  execute on function public.list_errors()                 to authenticated;
grant  execute on function public.clear_errors()                to authenticated;
grant  execute on function public.admin_confirm_payment(bigint) to authenticated;
