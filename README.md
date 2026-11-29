# JAMB-PREP
JAMB APP
Building the rest in order. This round is the money and free-days side: payments, referrals and tasks. First the database part.

Now the student app gets the Subscribe and Earn pages.

Still working: the student app now has Subscribe and Free days pages, and I'm adding the staff tab for tasks and payments next.

Payments, referrals, free days and tasks are built, but the live chat classroom and the redesign of the old `admin.html` are not done yet. I haven't run any of this, so test each step below before sharing with students.

**What's new**
- **Subscribe page.** Students tick the courses they want and choose 1 to 6 months. Each course has its own monthly price, so adding an extra course tops up the total. The price is worked out on the server, so a student can't edit the amount.
- **Payment confirmation.** After a student pays through Paystack, the Edge Function (`paystack-function.ts`) checks the payment with Paystack and confirms the amount matches. Only then does it add 30 days per month paid.
- **Free days page.**
  - **Invite link:** shows each student's link and how many friends joined. The referrer earns 7 days when the friend picks a course, capped at 10 rewarded referrals in 30 days. Both numbers can be changed in the `settings` table.
  - **Tasks:** students send a phone number or handle plus an optional screenshot. Screenshots go to a private folder that only that student and staff can open.
- **Staff review.** In the new "Tasks and payments" tab of `admin-exams.html`, you publish tasks, open each screenshot, and approve or reject. Approval adds the free days, and each submission can only be reviewed once.
- **Free days** are added to the student's first course.
- **No automatic checks.** WhatsApp, Facebook, X and Instagram posts can't be checked automatically, so your review is the check. To confirm a WhatsApp status, look for the student's number among your status viewers.

**Setup, in order**
1. Run `003_payments_referrals_tasks.sql` in the SQL Editor.
2. In Supabase, go to Edge Functions, create a function named `paystack` and paste in `paystack-function.ts`. Turn **Verify JWT** off.
3. Under Edge Functions, then Secrets, add `PAYSTACK_SECRET_KEY` with your Paystack secret key. Never put that key in the GitHub files.
4. In Paystack, set the webhook URL to `https://hsjaopfkyltvjpsxhdii.supabase.co/functions/v1/paystack`.
5. In `index.html`, find the SETTINGS comment near the bottom. Set `PAYSTACK_PK` to your Paystack public key (starts with `pk_`). Set `APP_LINK` to your Telegram link, such as `https://t.me/YourBot/app?startapp=`. I don't know your bot's name, so tell me or fill it in. If you leave `APP_LINK` empty, students share the web link.
6. Upload `index.html` and `admin-exams.html` to GitHub. Set prices on your courses (in the `courses` table for now) and test with Paystack's test keys before going live.

One side effect: students can now edit only their name and phone on their own profile. Role, referral code and who referred them are locked.

**Still to build, next:** the live classroom (link and stream modes, then the chat classroom with locked or open chat, raised hands, scheduled messages and polls), plus the full redesign of `admin.html`. Say go and I'll start with the live classroom.
