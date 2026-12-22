# Qorevia JAMB Prep: deployment guide

## 1. Upload to GitHub (the whole folder, same level as index.html)
index.html, dashboard.html, admin.html, admin-exams.html, teach.html,
sb.js (your existing file), ui.css, math.js,
mod-content.js, mod-classes.js, mod-studio.js, mod-students.js,
logo.jpg, icon-192.png

## 2. Supabase: SQL (SQL Editor, run each file ONCE, in this order)
You already ran 001 to 016. Now run, in order:
017 syllabus structure
018 chemistry
019 course-scoped subjects (students only see their own course's subjects)
020 student management
021 maths, english, literature, crs
022 biology, physics, government, economics
023 commerce, accounts, geography, history, islamic studies, agric
024 lesson progress and duplicate protection
025 more student editing
026 syllabus restore
027 JAMB's REVISED 2027 syllabus (Physics, Chemistry, Government, Commerce, English, Literature, History)
After 027, re-run 018, 021, 022 and 023 once more only if you want deleted syllabus
items to be restorable (it fills the record that "Restore them" uses).

## 3. Supabase: the AI function
Edge Functions > ai-content > Code: delete everything, paste ai-content-function.ts, Deploy (keep "Verify JWT" ON).
Edge Functions > Secrets: GEMINI_API_KEY (free key from Google AI Studio).
Then open Studio > "Test AI connection". It should say Connected.

## 4. Test with a real account before launch (things I could not test from here)
- Student: sign up, pick a course, open a lesson, press Back, answer questions, check a maths formula looks typeset.
- Student: make sure only the course's subjects show (a Law student must not see Chemistry).
- Admin: Studio > write one lesson end to end (outline, sections, sketch, questions, save). Then delete its cards in Content and check the Studio notices.
- Admin: Students > open a student, try an exact end date, change course; try "change login email" and "temporary password" on a TEST student first.
- One real payment end to end (Paystack) and confirm the account activates.

## 5. What is NOT done yet
- Syllabus for 10 subjects: Computer Studies, Physical and Health Education, Home Economics, Music, Art, Hausa, Yoruba, Igbo, French, Arabic.
- Leaderboard upgrade (weekly/monthly/yearly podium, points-to-top, wall of fame) is designed but not built.
- Nothing has been viewed on a real phone by me: please check the Classes and Students screens on a phone.
