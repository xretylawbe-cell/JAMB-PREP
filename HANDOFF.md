# READ FIRST (last updated 22 December 2026)

Do not ask the owner these again.

| Question | Answer |
| --- | --- |
| Where is the database? | The live Supabase project the app already points to (hsjaopfkyltvjpsxhdii). |
| Is the original base schema needed? | No, not for the live project. It already exists there. |
| Are 001 to 016 applied? | Yes. The owner confirmed it. Checked: courses, payments and lesson_pages exist, and 001's columns and security changes are in place. |
| Are all the files here? | sql/001 to 027, sb.js and both Edge Functions are included. |
| Does it work? | The owner reports everything is working fine. |
| Where is the code? | GitHub xretylawbe-cell/JAMB-PREP (public: no secret keys). |

- reference/ is only for rebuilding on a new, empty project. Never run it on the live one. It was built from an export that does not match the live database, so verify it first.
- Run status of 017 to 027 on the live project has not been separately checked.
- Update this file after every change: what changed, what was tested, what is left.

## Change log
- 22 Dec 2026: added sql/033 (fuller detail for 028 to 032; 402 more items, no duplicates on a second run). Run after 032. Objectives are still shortened summaries. Full coverage was checked by eye against unofficial sources, not JAMB's PDFs. The 15 subjects from 018 to 027 were not rechecked. All syllabus lessons are empty hidden drafts: they need content, questions and publishing.
- 22 Dec 2026: added sql/029 PHE (35), 030 Fine Art (13), 031 French (4), 032 Igbo (13), from jambsyllabus.pages.dev. Ran twice on a test database with no errors or duplicates. run_028_to_032.sql (outside this folder) combines 028 to 032. Not yet run on the live project. Left: Home Economics, Music, Hausa, Yoruba, Arabic (033 onward; check the December 2026 revisions of Home Economics, Music and Arabic).
- 22 Dec 2026: added sql/028 (Computer Studies, 34 topics). Ran twice on a test database with no errors or duplicates. Not yet run on the live project. Compare with JAMB's PDF (one site counts 32 topics). Still to do: Physical and Health Education, Home Economics, Music, Art, Hausa, Yoruba, Igbo, French, Arabic (029 onward).
- 22 Dec 2026: fixed sql/004 so it can run on a database that already has 010. Tested with a full run and a second run on a test database. Do not delete 004; later files depend on it. No need to run it again on the live project.
- 22 Dec 2026: added sql/001 to 016, sb.js and paystack-function.ts. All migrations ran on an empty test database using the reconstructed base in reference/. Test-suite paths still point to the old folder, and visuals-suite.js has an outdated fake database.

---

# Qorevia JAMB Prep: handoff summary

Qorevia Academy is a branch of Xretys Academy. This document describes the app as it stands (December 2026), so that someone can rebuild or continue it elsewhere. It is honest about what was tested and what was not.

## 1. What the app is

A JAMB exam-preparation app for Nigerian students (WAEC, NECO and Post-UTME are planned later). Students open it from a Telegram bot link that points to a GitHub Pages site.

- **Course-based.** A student registers for one course (a Nigerian degree course with its JAMB subject combination). A switch lets the admin allow more than one.
- **Monthly subscription per course**, paid with Paystack. The admin sets prices later. The app launches free first: no prices are shown at registration, and the admin chooses what is free during free events.
- **Free days** can be earned through referral links and verified tasks (social media tasks with screenshot proof), and through redeem codes that have claim limits and expiry.
- **Learning style** like SoloLearn: subject, topics, subtopics, sub-subtopics, one short card at a time, with quiz questions inside lessons.
- **Practice and tests:** timed JAMB-style mock exams, single-subject tests, daily challenge, streaks and a weekly leaderboard.
- **Live classes** in three forms: a meeting link, a video stream, and a text classroom built from blocks (text, image, pause, file) that runs on a schedule while the admin is offline, with locked or open chat, hand-raising, polls, reactions and likes.
- **One staff dashboard** that works like an app, with roles and permissions for any staff member, and a teacher area with profile, courses and salary.

## 2. How it is built

| Part | What it is |
| --- | --- |
| Front end | Plain HTML and JavaScript pages. No build step, no framework. Hosted on GitHub Pages (repository: xretylawbe-cell/JAMB-PREP, which is PUBLIC, so never commit secret keys). |
| Backend | Supabase: Postgres database, Auth, Storage (bucket lesson-media), and two Edge Functions. |
| Supabase client | sb.js, a small hand-written client, because the owner could not download the Supabase library. It supports auth, queries (with range paging), RPC, storage and functions. |
| Payments | Paystack. An Edge Function verifies payments on the server and a database function activates the account. An admin can confirm a stuck payment by hand. |
| AI | The ai-content Edge Function calls Gemini (default model alias gemini-flash-latest, with automatic fallback to other Flash models) or Anthropic if a key is set. Staff only, with a daily limit per person. |
| Maths display | KaTeX loaded from the jsDelivr CDN by math.js, with a built-in fallback formatter if it cannot load. |
| Design | One shared stylesheet, ui.css, in the Qorevia purple and gold from the logo. |

**Important design rule:** the database is the source of truth. Security is enforced in Postgres (row level security and security-definer functions), not only in the screens.

## 3. The files

- **index.html**: the student app (home, learn, test, classes, profile, notifications, leaderboard, lesson player with a Back button, tasks, referrals).
- **dashboard.html**: the staff dashboard shell (sidebar on desktop, bottom bar on phones) that loads the screens below.
- **mod-content.js**: subjects, topics, subtopics, sub-subtopics, lesson cards, questions; edit, reorder, publish, delete; Explain more and Add sketch on a card.
- **mod-studio.js**: the AI Studio (make questions, write lessons in batches, extract questions from text or PDF, review reported mistakes).
- **mod-classes.js**: live class setup and the text-classroom flow builder.
- **mod-students.js**: student management.
- **teach.html, admin.html, admin-exams.html**: older pages still used inside the dashboard (teacher console, content fallback, promos and tasks and payments).
- **ui.css**, **math.js**, **sb.js**, **logo.jpg**, **icon-192.png**.
- **ai-content-function.ts** and the Paystack function (paystack-function.ts): the two Edge Functions.
- **sql/**: migrations 017 to 027 (written in this phase). Migrations 001 to 016 were written earlier and are included.
- **tests/**: Node test suites that run the real code against fakes.

## 4. The database (migrations)

| Migration | What it adds |
| --- | --- |
| 001, 002 | Base schema (profiles, courses, subjects, topics, lessons, questions, attempts, progress). Included. They build on an earlier base schema that already exists in the live project. |
| 003 to 004 | Payments, referrals, tasks, free mode, redeem codes, app switches |
| 005 to 006 | Live classroom and chat flows |
| 007 to 009 | Courses, roles and permissions, lesson pages, teachers and payroll |
| 010 to 012 | Code limits, voice notes, notifications, task media, error reports, payment fix |
| 013 | Points, streaks, daily challenge, weekly leaderboard |
| 014 to 016 | Content studio (AI usage limit, import\_questions, report a mistake), content overview, starter question bank |
| 017 | Syllabus structure: topics get objectives; lessons can sit under a lesson (sub-subtopics); syllabus loader |
| 018, 021, 022, 023 | The official syllabus data for 15 subjects |
| 019 | Students see only the subjects of their own course, enforced with restrictive row level security; one flag makes a subject visible to everyone (Use of English) |
| 020, 025 | Student management: list, profile, access, suspend, notes, messages, exact end dates, change course; admin-only email and temporary password |
| 024 | lesson\_plans (so a lesson written in batches can be continued) and duplicate-proof question saving |
| 026 | syllabus\_items, so deleted syllabus items can be restored |
| 027 | JAMB’s revised 2027 syllabus (Physics, Chemistry, Government, Commerce, English, Literature, History) |

**Lessons** are rows in lessons (topic\_id, optional parent\_id for a sub-subtopic). Each lesson has lesson\_pages of kind text, image, video, audio or quiz. Question text, options and explanations are stored as text and may contain LaTeX between dollar signs.

## 5. What is built

**Student app:** registration and course choice, free-mode access, referral links, tasks with proof, redeem codes, lessons (cards, quizzes, Back button, progress), mock and subject tests, daily challenge, streaks, weekly leaderboard with opt-out, notification bell, live classes, Paystack payment, problem reports, course-scoped subjects, typeset maths, tables, lists and tip boxes, sketches and pictures in lessons.

**Staff:** grouped dashboard; Courses and prices (search, categories, offered switch, subjects per course, new course, give access days); Content editor; AI Studio; Classes; Students (search, filters, profile with Overview, Access, Payments, Progress and Notes, edit details, exact end date, change course, suspend, message, delete, CSV export); Team and roles; Payroll; Notifications; free events and codes; tasks and payments.

**AI Studio:** question generation with a second pass that checks the answer key; duplicate protection (the AI function drops near-duplicates against the last 300 questions, and the database skips exact repeats); lessons written as an outline then a few sections at a time, shown as short phone-sized cards (about 4 to 6 lines each); tables kept with their lead-in sentence; sketches drawn as safe SVG and uploaded as pictures; Explain more on any card; picture suggestions; progress saved so a lesson can be continued; a Test AI connection button; clear errors.

**Syllabus loaded (15 of 25 subjects), from the JAMB syllabus on IBASS via the mirror jambsyllabus.pages.dev, as revised in 2027:** Chemistry, Mathematics, English, Literature in English, CRS, Biology, Physics, Government, Economics, Commerce, Principles of Accounts, Geography, History, Islamic Religious Studies, Agricultural Science. Every topic has its official objectives, subtopics and sub-subtopics. Lessons are created as hidden drafts for the teacher to write.

## 6. What is left

**Syllabus data (see change log; Computer Studies is now done):** Computer Studies (32 topics), Physical and Health Education (35), Home Economics (25), Music (28), Art (13), Hausa (23), Yoruba (20), Igbo (14), French (4), Arabic (5). Arabic, Home Economics and Music were also revised by JAMB in December 2026. The pattern is in sql/021 to 023: a JSON payload per subject passed to seed\_syllabus. Always compare with JAMB’s own PDF before release.

**Features planned but not built:**

- Leaderboard upgrade: weekly, monthly and yearly podium (1st, 2nd, 3rd), each student sees their rank and the points needed to reach the top, saved past winners, later a Wall of Fame with pictures. The current leaderboard is weekly only with a top 10 (2 points per correct answer, 10 per finished lesson, 10 per daily challenge).
- Weak-topic report for each student
- Past questions by year
- Telegram reminders
- Ask-a-teacher
- Parent link
- Offline lessons
- WAEC, NECO and Post-UTME content
- Student pictures and a Wall of Fame
- Leaderboard grouping “by area” (the owner still needs to say whether this means subject, course or state)

## 7. Honest status: what was and was not tested

**Tested** (Node test suites that run the real front-end and function code against fake databases and a fake AI): the Studio flows, duplicate filtering, card splitting, the sketch safety filter, the maths renderer, the lesson Back button, the Students screen through the real dashboard, the drop-down pickers with more than 1,000 rows, and the deleted-content handling.

**Never run against the real thing:** migrations 017 to 027 (no Postgres was available), the Edge Functions on Supabase, real Gemini calls, the KaTeX CDN, sketch upload to real storage, the admin email and password tools, Paystack end to end, and any screen on a real phone. Treat all of these as unverified until you test them.

**Known assumptions:** some column names (for example profiles.created\_at, student\_courses.access\_until, exam\_attempts.score) were taken from how the existing code uses them, because migrations 001 and 002 were not available at the time. If a migration fails, send the exact error.

## 8. Rebuilding it somewhere else

- **Keep the Postgres schema and functions.** Almost all business rules (payments, access, points, student management, course scoping) live in SQL functions and policies. They move to any Postgres host. If you leave Supabase, you must replace Auth, Storage, the REST layer and the two Edge Functions.
- **The front end is replaceable.** Each screen is a thin layer over table queries and RPC calls. A new front end (React, Flutter and so on) only needs those calls.
- **The data you cannot easily recreate** is the syllabus JSON inside sql/018 and sql/021 to sql/027, and the lessons and questions in the database. Back these up first.
- **Secrets** (keep out of GitHub): Paystack secret key, GEMINI\_API\_KEY (or an Anthropic key), the Supabase service role key. Only the publishable (anon) key belongs in the front end.
- **Order of SQL**: 001 to 016, then 017 to 027 (see DEPLOY.md). Then deploy the two Edge Functions and set their secrets.

## 9. Suggested next steps

1. Keep using the live Supabase project; run only migrations not yet applied.
2. Test one student journey and one staff journey end to end, including one real payment.
3. Load the remaining 10 subjects’ syllabus.
4. Check the Classes and Students screens on real phones.
5. Build the leaderboard upgrade, then weak-topic reports and past questions by year.
6. Do a security review before launch (row level security, the public repository, keys).
