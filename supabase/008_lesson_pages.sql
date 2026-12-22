-- =====================================================================
-- JAMB Prep Academy - Migration 008: lesson pages
-- A lesson (subtopic) is now a short series of pages: text, image, video,
-- audio and quick questions. Lessons with no pages still work: the app
-- splits their notes into cards automatically.
-- Run AFTER 007. Safe to re-run.
-- =====================================================================
create table if not exists public.lesson_pages (
  id bigint generated always as identity primary key,
  lesson_id bigint not null references public.lessons(id) on delete cascade,
  position int not null default 0,
  kind text not null check (kind in ('text','image','video','audio','quiz')),
  title text,
  body text,                 -- text, caption, or the quiz question
  media_url text,
  options jsonb,             -- quiz: ["option A","option B",...]
  correct_index int,         -- quiz: 0-based position of the right option
  explanation text,
  created_at timestamptz not null default now()
);
create index if not exists lesson_pages_idx on public.lesson_pages (lesson_id, position, id);
alter table public.lesson_pages enable row level security;

-- a student can read the pages of any lesson they are allowed to see
drop policy if exists "Read lesson pages" on public.lesson_pages;
create policy "Read lesson pages" on public.lesson_pages for select to authenticated
  using (exists (select 1 from public.lessons l where l.id = lesson_id) or public.is_academy_staff());
drop policy if exists "Staff manage lesson pages" on public.lesson_pages;
create policy "Staff manage lesson pages" on public.lesson_pages for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

-- pictures, audio and video for lesson pages (public to read, staff upload)
insert into storage.buckets (id, name, public) values ('lesson-media', 'lesson-media', true)
on conflict (id) do nothing;
drop policy if exists "lesson media staff write"  on storage.objects;
drop policy if exists "lesson media staff delete" on storage.objects;
create policy "lesson media staff write" on storage.objects for insert to authenticated
  with check (bucket_id = 'lesson-media' and public.is_academy_staff());
create policy "lesson media staff delete" on storage.objects for delete to authenticated
  using (bucket_id = 'lesson-media' and public.is_academy_staff());
