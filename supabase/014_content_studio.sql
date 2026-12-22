-- =====================================================================
-- JAMB Prep Academy - Migration 014: content studio
--   * JAMB syllabus topics for the main subjects (names only, review them)
--   * import questions as hidden drafts, then publish a whole subject at once
--   * a daily limit on AI use (protects your AI bill)
--   * students can report a mistake in a question; staff see the reports
-- Run AFTER 013. Safe to re-run (topics already there are skipped).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Topics from the JAMB syllabus (matched to your subjects by short name or name)
-- ---------------------------------------------------------------------
do $$
declare r record; sid bigint; t text; i int; n int := 0;
begin
  for r in select * from (values
   ('use-of-english','Use of English', array['Comprehension and reading skills','Cloze passages','Summary writing','Vocabulary: synonyms and antonyms','Sentence structure and grammar','Concord (agreement)','Tenses and verb forms','Idioms and figures of speech','Oral English: vowels and consonants','Oral English: stress and rhythm','Register and usage','Punctuation and spelling','Literary text appreciation']),
   ('mathematics','Mathematics', array['Number bases','Fractions, decimals and approximations','Indices, logarithms and surds','Sets','Variation and proportion','Algebraic expressions and equations','Quadratic equations','Inequalities','Sequences and series','Plane geometry and mensuration','Trigonometry and bearings','Coordinate geometry','Differentiation','Integration','Statistics','Probability','Matrices and determinants']),
   ('physics','Physics', array['Measurements and units','Scalars and vectors','Motion','Gravitational field','Equilibrium of forces and moments','Work, energy and power','Simple machines','Pressure and fluids','Temperature and heat','Gas laws','Waves and sound','Light and optics','Electrostatics','Current electricity','Magnetism and electromagnetism','Atomic and nuclear physics','Electronics']),
   ('chemistry','Chemistry', array['Separation of mixtures','Atomic structure and the periodic table','Chemical bonding','Stoichiometry and the mole','Gas laws','Acids, bases and salts','Oxidation and reduction','Electrolysis','Energy changes','Rates of reaction and equilibrium','Non-metals and their compounds','Metals and their compounds','Hydrocarbons','Alkanols, alkanoic acids and esters','Polymers and natural products','Water and solutions','Environmental pollution']),
   ('biology','Biology', array['Cell structure and function','Classification of living things','Nutrition','Transport systems','Respiration','Excretion','Reproduction','Growth and development','Coordination and control','Genetics and heredity','Evolution','Ecology and ecosystems','Microorganisms and disease','Conservation of resources']),
   ('economics','Economics', array['Basic economic concepts','Demand and supply','Theory of production','Cost and revenue','Market structures','National income','Money and banking','Public finance','International trade','Economic systems','Population','Agriculture and industry','Inflation and unemployment','Economic development and planning','ECOWAS, OPEC and economic bodies']),
   ('government','Government', array['Basic concepts of government','Forms of government','Political ideologies','Constitutions','Arms of government','Federalism','Elections and political parties','The civil service','Local government','Pre-colonial political systems in Nigeria','Colonial administration','Nationalism and independence','Nigerian constitutional development','Military rule','Foreign policy','International organisations']),
   ('literature-in-english','Literature in English', array['Literary terms and devices','Drama','Prose','Poetry','African drama texts','African prose texts','African poetry texts','Non-African drama texts','Non-African prose texts','Non-African poetry texts']),
   ('crs','Christian Religious Studies', array['Creation and the fall','The patriarchs','Moses and the Exodus','The covenant and the law','Leadership in Israel','The divided kingdom and the prophets','Exile and return','Birth and early life of Jesus','The ministry and teachings of Jesus','Parables and miracles','The passion, death and resurrection','The early church','Paul and the letters','Christian living and morality']),
   ('irs','Islamic Religious Studies', array['The Qur''an and revelation','Hadith and Sunnah','Tawhid (oneness of Allah)','Prophets in Islam','The life of Prophet Muhammad','The pillars of Islam','The caliphs','Islamic law (Shariah)','Family life and marriage','Islamic economics and charity','Muslim life in Nigeria']),
   ('commerce','Commerce', array['Commerce and trade','Occupations and production','Types of business organisation','Home trade','Foreign trade','Documents in trade','Banking and finance','Insurance','Transport and warehousing','Communication','Advertising and marketing','The stock exchange','Consumer protection','Business ethics and regulation']),
   ('geography','Geography', array['Practical geography and map reading','The earth and rocks','Weather and climate','Vegetation','Soils','Landforms and water bodies','Population','Settlement','Agriculture','Industry','Transport and trade','Regional geography of Nigeria and West Africa','Resources and conservation','Environmental problems']),
   ('history','History', array['Sources and methods of history','Pre-colonial states of West Africa','Trans-Saharan trade','The Atlantic slave trade','European contact and exploration','Colonial rule in Nigeria','Nationalism and the road to independence','Nigeria since independence','Pan-Africanism and the African Union']),
   ('agricultural-science','Agricultural Science', array['Introduction to agriculture','Soil science','Crop production','Animal production','Farm tools and machinery','Agricultural economics','Pests and diseases','Forestry and fisheries','Agricultural extension']),
   ('fine-art','Fine Art', array['Elements and principles of art','Drawing and painting','Sculpture and ceramics','Textiles and graphics','Art history and appreciation']),
   ('music','Music', array['Rudiments of music','Music theory and notation','Music history','Nigerian and African music','Musical instruments','Forms and styles'])
  ) as t(slug, sname, topics) loop
    select id into sid from public.subjects
     where slug = r.slug or lower(name) = lower(r.sname) order by (slug = r.slug) desc limit 1;
    if sid is null then continue; end if;
    i := 0;
    foreach t in array r.topics loop
      i := i + 1;
      if not exists (select 1 from public.topics where subject_id = sid and lower(name) = lower(t)) then
        insert into public.topics (subject_id, name, sort_order, is_published) values (sid, t, i, true);
        n := n + 1;
      end if;
    end loop;
  end loop;
  raise notice 'Added % topics', n;
end $$;

-- ---------------------------------------------------------------------
-- 2. Import questions as hidden drafts, publish a whole subject when ready
-- ---------------------------------------------------------------------
create or replace function public.import_questions(p_subject_id bigint, p_rows jsonb)
returns int language plpgsql security invoker set search_path = public as $$
declare r jsonb; v_q bigint; v_opt bigint; v_correct bigint; v_topic bigint; lbl text; n int := 0;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := n + 1;
    if coalesce(r->>'question', '') = '' then raise exception 'Row %: question text is empty', n; end if;
    v_topic := null;
    if coalesce(r->>'topic', '') <> '' then
      select id into v_topic from public.topics
       where subject_id = p_subject_id and lower(name) = lower(trim(r->>'topic')) limit 1;
      if v_topic is null then
        raise exception 'Row %: the topic "%" was not found in this subject', n, r->>'topic';
      end if;
    end if;
    insert into public.questions (subject_id, topic_id, question_text, difficulty, question_year, is_published)
    values (p_subject_id, v_topic, r->>'question',
            coalesce(nullif(r->>'difficulty', ''), 'medium'), nullif(r->>'year', '')::int,
            coalesce((r->>'published')::boolean, true))
    returning id into v_q;
    v_correct := null;
    foreach lbl in array array['A','B','C','D'] loop
      if coalesce(r->>lower(lbl), '') <> '' then
        insert into public.question_options (question_id, option_label, option_text)
        values (v_q, lbl, r->>lower(lbl)) returning id into v_opt;
        if upper(coalesce(r->>'correct', '')) = lbl then v_correct := v_opt; end if;
      end if;
    end loop;
    if v_correct is null then
      raise exception 'Row %: "correct" must be A, B, C or D and that option must exist', n;
    end if;
    insert into public.question_answers (question_id, correct_option_id, explanation)
    values (v_q, v_correct, nullif(r->>'explanation', ''));
  end loop;
  return n;
end;
$$;

create or replace function public.publish_hidden_questions(p_subject_id bigint)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  update public.questions set is_published = true where subject_id = p_subject_id and not is_published;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Daily limit on AI use (change the number with: update settings set value='400' where key='ai_daily_limit')
-- ---------------------------------------------------------------------
insert into public.settings (key, value) values ('ai_daily_limit', '200') on conflict (key) do nothing;
create table if not exists public.ai_usage (
  user_id uuid not null,
  day date not null default current_date,
  calls int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;   -- only the function below touches it

create or replace function public.ai_use(p_calls int default 1)
returns int language plpgsql security definer set search_path = public as $$
declare v_limit int; v_used int;
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  v_limit := coalesce((select value::int from public.settings where key = 'ai_daily_limit'), 200);
  insert into public.ai_usage (user_id, day, calls) values (auth.uid(), current_date, 0)
  on conflict (user_id, day) do nothing;
  select calls into v_used from public.ai_usage where user_id = auth.uid() and day = current_date for update;
  if v_used + p_calls > v_limit then
    raise exception 'Daily AI limit reached (% requests). It resets tomorrow.', v_limit;
  end if;
  update public.ai_usage set calls = calls + p_calls where user_id = auth.uid() and day = current_date;
  return v_limit - v_used - p_calls;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. "Report a mistake" from students, and the staff list
-- ---------------------------------------------------------------------
create table if not exists public.question_reports (
  id bigint generated always as identity primary key,
  question_id bigint not null references public.questions(id) on delete cascade,
  student_id uuid not null references public.profiles(id) on delete cascade,
  reason text,
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  unique (question_id, student_id)
);
alter table public.question_reports enable row level security;
drop policy if exists "Staff manage reports" on public.question_reports;
create policy "Staff manage reports" on public.question_reports for all to authenticated
  using (public.is_academy_staff()) with check (public.is_academy_staff());

-- only a student who has finished a test containing the question can report it
create or replace function public.report_question(p_question bigint, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please sign in first'; end if;
  if not exists (select 1 from public.exam_answers ea
                 join public.exam_attempts a on a.id = ea.attempt_id
                 where ea.question_id = p_question and a.student_id = auth.uid() and a.status = 'submitted') then
    raise exception 'You can report a question after you finish a test that has it';
  end if;
  insert into public.question_reports (question_id, student_id, reason)
  values (p_question, auth.uid(), left(nullif(trim(coalesce(p_reason, '')), ''), 300))
  on conflict (question_id, student_id) do update set reason = excluded.reason, resolved = false, created_at = now();
end;
$$;

create or replace function public.list_reports()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  return (select coalesce(jsonb_agg(x.j order by x.cnt desc), '[]'::jsonb) from (
    select count(*) as cnt, jsonb_build_object(
      'question_id', q.id, 'subject', s.name, 'topic', t.name, 'text', q.question_text,
      'published', q.is_published, 'count', count(*),
      'reasons', (select coalesce(jsonb_agg(rr.reason), '[]'::jsonb) from (
                    select reason from public.question_reports
                    where question_id = q.id and not resolved and reason is not null limit 3) rr),
      'options', (select coalesce(jsonb_agg(jsonb_build_object('label', o.option_label, 'text', o.option_text,
                    'correct', o.id = qa.correct_option_id) order by o.option_label), '[]'::jsonb)
                  from public.question_options o where o.question_id = q.id),
      'explanation', qa.explanation) as j
    from public.question_reports r
    join public.questions q on q.id = r.question_id
    join public.subjects s on s.id = q.subject_id
    left join public.topics t on t.id = q.topic_id
    left join public.question_answers qa on qa.question_id = q.id
    where not r.resolved
    group by q.id, s.name, t.name, qa.correct_option_id, qa.explanation
    limit 100) x);
end;
$$;

create or replace function public.resolve_reports(p_question bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_academy_staff() then raise exception 'Staff only'; end if;
  update public.question_reports set resolved = true where question_id = p_question;
end;
$$;

revoke execute on function public.import_questions(bigint, jsonb)    from public, anon;
revoke execute on function public.publish_hidden_questions(bigint)   from public, anon;
revoke execute on function public.ai_use(int)                        from public, anon;
revoke execute on function public.report_question(bigint, text)      from public, anon;
revoke execute on function public.list_reports()                     from public, anon;
revoke execute on function public.resolve_reports(bigint)            from public, anon;
grant execute on function public.import_questions(bigint, jsonb)    to authenticated;
grant execute on function public.publish_hidden_questions(bigint)   to authenticated;
grant execute on function public.ai_use(int)                        to authenticated;
grant execute on function public.report_question(bigint, text)      to authenticated;
grant execute on function public.list_reports()                     to authenticated;
grant execute on function public.resolve_reports(bigint)            to authenticated;
