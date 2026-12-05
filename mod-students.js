/* mod-students.js: student management. List, filters, full profile, access, payments, progress, notes. */
window.Mods = window.Mods || {};
Mods.students = {
  html: '<div id="sm"></div>',
  css: ".mod-students .srow{display:flex;align-items:center;gap:12px;background:#fff;border:1px solid var(--line);border-radius:16px;padding:12px 14px;margin-bottom:8px;text-align:left;width:100%;transition:border-color .15s,box-shadow .15s,transform .12s}" +
    ".mod-students .srow:hover{border-color:#cdbff0;box-shadow:var(--sh);transform:translateY(-1px)}" +
    ".mod-students .av{width:42px;height:42px;border-radius:14px;background:linear-gradient(135deg,var(--ink),var(--ink2));color:var(--hi);display:grid;place-items:center;font:800 17px 'Bricolage Grotesque';flex:none}" +
    ".mod-students .sinfo{flex:1;min-width:0}.mod-students .sinfo b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".mod-students .sinfo .muted{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    ".mod-students .smeta{display:none;gap:6px;flex-wrap:wrap;justify-content:flex-end;max-width:320px}" +
    ".mod-students .kpi{cursor:pointer;text-align:left;transition:transform .12s,box-shadow .15s}.mod-students .kpi.on{box-shadow:0 0 0 3px var(--hi),var(--sh)}" +
    ".mod-students .kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:8px 0}" +
    ".mod-students .kv>div{background:var(--tint);border-radius:12px;padding:9px 12px}.mod-students .kv small{display:block;color:var(--mut);font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}" +
    ".mod-students .kv b{word-break:break-word}.mod-students .sec{margin:16px 0 6px;font:800 12px 'Bricolage Grotesque';color:var(--mut);text-transform:uppercase;letter-spacing:.08em}" +
    ".mod-students .tbl{width:100%;border-collapse:collapse;font-size:13.5px}.mod-students .tbl td,.mod-students .tbl th{padding:8px 6px;border-bottom:1px solid var(--line);text-align:left}.mod-students .tbl th{color:var(--mut);font-size:12px}" +
    "@media(min-width:700px){.mod-students .smeta{display:flex}}",

  mount: function (db, me) {
    if (!document.getElementById("css-students")) { var __s = document.createElement("style"); __s.id = "css-students"; __s.textContent = Mods.students.css; document.head.appendChild(__s); }
    var $ = function (id) { return document.getElementById(id); };
    var E = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
    var T = function (t, k) { if (typeof toast === "function") toast(t, k); else alert(t); };
    var D = function (x) { return x ? new Date(x).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "-"; };
    var DT = function (x) { return x ? new Date(x).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "-"; };
    var isAdmin = me && me.role === "admin";
    var S = { q: "", course: "", status: "all", rows: [], total: 0, sum: null, courses: [], busy: false };
    var PAGE = 30, tmr = null;

    function statusOf(r) {
      if (r.suspended) return { t: "Suspended", c: "r" };
      if (!r.courses.length) return { t: "No course", c: "y" };
      if (r.access_until && new Date(r.access_until) > new Date()) return { t: "Active until " + D(r.access_until), c: "g" };
      return { t: r.access_until ? "Expired " + D(r.access_until) : "Not paid yet", c: "y" };
    }
    async function rpc(name, args) { var r = await db.rpc(name, args || {}); if (r.error) throw new Error(r.error.message); return r.data; }

    /* ---------- main screen ---------- */
    function frame() {
      $("sm").innerHTML =
        '<div class="page-head"><div><h2>Students</h2><p>Search, review and manage every student account.</p></div><div class="acts"><button class="btn sec" id="sm_csv">Export list</button></div></div>' +
        '<div class="kpis" id="sm_k"></div>' +
        '<div class="toolbar"><input class="search" id="sm_q" placeholder="Search name, email or phone" aria-label="Search students"><select id="sm_c" aria-label="Course" style="max-width:260px"><option value="">All courses</option></select></div>' +
        '<div id="sm_list"></div><div class="row" style="justify-content:center;margin:14px 0"><button class="btn ghost hid" id="sm_more">Show more</button></div>';
      $("sm_q").oninput = function () { clearTimeout(tmr); tmr = setTimeout(function () { S.q = $("sm_q").value; load(true); }, 300); };
      $("sm_c").onchange = function () { S.course = $("sm_c").value; load(true); };
      $("sm_more").onclick = function () { load(false); };
      $("sm_csv").onclick = exportCsv;
      $("sm_k").onclick = function (e) { var b = e.target.closest("[data-s]"); if (!b) return; S.status = b.dataset.s; drawKpis(); load(true); };
      $("sm_list").onclick = function (e) { var b = e.target.closest("[data-id]"); if (b) openStudent(b.dataset.id); };
    }
    function drawKpis() {
      var s = S.sum || {}, k = [["all", s.total, "All students"], ["active", s.active, "Active"], ["expired", s.expired, "Expired or unpaid"], ["no_course", s.no_course, "No course yet"], ["suspended", s.suspended, "Suspended"]];
      $("sm_k").innerHTML = k.map(function (x) { return '<button class="kpi ' + (S.status === x[0] ? "on" : "") + '" data-s="' + x[0] + '"><b>' + (x[1] == null ? "-" : x[1]) + "</b><span>" + x[2] + "</span></button>"; }).join("") +
        '<div class="kpi"><b>' + (s.new_week == null ? "-" : s.new_week) + "</b><span>Joined this week</span></div>";
    }
    function row(r) {
      var st = statusOf(r), ini = ((r.name || r.email || "?").trim()[0] || "?").toUpperCase();
      return '<button class="srow" data-id="' + r.id + '"><span class="av">' + E(ini) + '</span><span class="sinfo"><b>' + E(r.name || "No name") + '</b><span class="muted">' + E(r.email || "") + (r.phone ? " · " + E(r.phone) : "") + '</span></span>' +
        '<span class="smeta">' + r.courses.slice(0, 2).map(function (c) { return '<span class="tag">' + E(c) + "</span>"; }).join("") + (r.courses.length > 2 ? '<span class="tag">+' + (r.courses.length - 2) + "</span>" : "") + "</span>" +
        '<span class="tag ' + st.c + '">' + E(st.t) + "</span></button>";
    }
    function drawList() {
      $("sm_list").innerHTML = S.rows.length ? '<div class="muted" style="margin:0 0 8px">Showing ' + S.rows.length + " of " + S.total + "</div>" + S.rows.map(row).join("") : '<div class="empty">No students match.</div>';
      $("sm_more").classList.toggle("hid", S.rows.length >= S.total);
    }
    async function load(reset) {
      if (S.busy) return; S.busy = true;
      try {
        if (reset) S.rows = [];
        var d = await rpc("student_list", { p_search: S.q || null, p_course: S.course ? +S.course : null, p_status: S.status, p_limit: PAGE, p_offset: S.rows.length });
        S.total = d.total; S.rows = S.rows.concat(d.rows || []); drawList();
      } catch (e) { $("sm_list").innerHTML = '<div class="note err">' + E(e.message) + (/function|exist|schema/i.test(e.message) ? " Run migration 020 in Supabase first." : "") + "</div>"; }
      S.busy = false;
    }
    async function refreshAll() { try { S.sum = await rpc("student_summary"); drawKpis(); } catch (e) { /* shown by the list */ } await load(true); }

    async function exportCsv() {
      T("Preparing the file...");
      var all = [], off = 0, d;
      try { do { d = await rpc("student_list", { p_search: S.q || null, p_course: S.course ? +S.course : null, p_status: S.status, p_limit: 100, p_offset: off }); all = all.concat(d.rows); off += 100; } while (all.length < d.total && off < 5000); }
      catch (e) { return T(e.message, "err"); }
      var q = function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; };
      var csv = ["Name,Email,Phone,Joined,Courses,Access until,Tests taken,Lessons completed,Suspended"].concat(all.map(function (r) { return [r.name, r.email, r.phone, D(r.joined), r.courses.join("; "), D(r.access_until), r.tests, r.lessons, r.suspended ? "yes" : "no"].map(q).join(","); })).join("\n");
      var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" })); a.download = "qorevia-students.csv"; document.body.appendChild(a); a.click(); a.remove();
      T(all.length + " students exported", "ok");
    }

    /* ---------- one student ---------- */
    var cur = null, tab = "o", ov = null;
    async function openStudent(id, keepTab) {
      if (!keepTab) tab = "o";
      try { cur = await rpc("student_detail", { p_id: id }); } catch (e) { return T(e.message, "err"); }
      if (ov) { ov.close(); ov = null; }
      var p = cur.profile;
      ov = modal({ title: p.name || p.email || "Student", body: '<div id="sd"></div>' });
      ov.querySelector(".mdl").style.maxWidth = "760px";
      var close = ov.close; ov.close = function () { close(); ov = null; load(true); refreshSum(); };
      drawStudent();
    }
    async function refreshSum() { try { S.sum = await rpc("student_summary"); drawKpis(); } catch (e) { /* ignore */ } }
    function reopen() { return openStudent(cur.profile.id, true); }

    function drawStudent() {
      var p = cur.profile, st = p.suspended ? { t: "Suspended", c: "r" } : statusOf({ suspended: false, courses: cur.courses, access_until: cur.courses.reduce(function (m, c) { return c.access_until && (!m || c.access_until > m) ? c.access_until : m; }, null) });
      var tabs = [["o", "Overview"], ["a", "Access"], ["p", "Payments"], ["g", "Progress"], ["n", "Notes (" + cur.notes.length + ")"]];
      $("sd").innerHTML = '<div class="row" style="margin-bottom:10px"><span class="tag ' + st.c + '">' + E(st.t) + "</span>" + (p.suspended && p.suspended_reason ? '<span class="muted">Reason: ' + E(p.suspended_reason) + "</span>" : "") + "</div>" +
        '<div class="seg" id="sd_t">' + tabs.map(function (t) { return '<button data-t="' + t[0] + '" class="' + (tab === t[0] ? "on" : "") + '">' + t[1] + "</button>"; }).join("") + '</div><div id="sd_b" style="min-height:240px"></div>';
      $("sd_t").onclick = function (e) { var b = e.target.closest("[data-t]"); if (!b) return; tab = b.dataset.t; drawStudent(); };
      ({ o: tOverview, a: tAccess, p: tPay, g: tProg, n: tNotes })[tab]();
    }
    var kv = function (a) { return '<div class="kv">' + a.map(function (x) { return "<div><small>" + x[0] + "</small><b>" + (x[1] == null || x[1] === "" ? "-" : E(x[1])) + "</b></div>"; }).join("") + "</div>"; };

    function tOverview() {
      var p = cur.profile;
      $("sd_b").innerHTML = kv([["Email", p.email], ["Phone", p.phone], ["Joined", D(p.joined)], ["Last active", cur.last_active ? DT(cur.last_active) : "Not yet"], ["Referral code", p.referral_code], ["Referred by", p.referred_by]]) +
        '<div class="sec">Contact details</div><div class="grid"><div class="field"><label>Full name</label><input id="sd_n" value="' + E(p.name || "") + '"></div><div class="field"><label>Phone</label><input id="sd_ph" value="' + E(p.phone || "") + '"></div></div>' +
        '<div class="row" style="margin-bottom:6px"><label class="switch"><input type="checkbox" id="sd_lb" ' + (p.hide_leaderboard ? "" : "checked") + '><i></i>Show on the leaderboard</label></div>' +
        (isAdmin ? '<div class="sec">Login account</div><div class="row" style="margin-bottom:10px"><button class="btn sec sm" id="sd_em">Change login email</button><button class="btn sec sm" id="sd_pw">Set a temporary password</button></div>' : "") +
        '<div class="row"><button class="btn" id="sd_save">Save details</button><button class="btn sec" id="sd_msg">Send a message</button>' +
        (p.suspended ? '<button class="btn hi" id="sd_unsus">Restore account</button>' : '<button class="btn danger" id="sd_sus">Suspend account</button>') + "</div>" +
        (isAdmin ? '<div class="sec">Danger zone</div><button class="btn danger sm" id="sd_del">Delete this account permanently</button>' : "");
      $("sd_save").onclick = async function () { try { await rpc("student_update_profile", { p_student: p.id, p_name: $("sd_n").value, p_phone: $("sd_ph").value }); T("Details saved", "ok"); reopen(); } catch (e) { T(e.message, "err"); } };
      $("sd_msg").onclick = function () { message(p); };
      $("sd_lb").onchange = async function () { try { await rpc("student_set_leaderboard", { p_student: p.id, p_hide: !$("sd_lb").checked }); T($("sd_lb").checked ? "Shown on the leaderboard" : "Hidden from the leaderboard", "ok"); } catch (e) { T(e.message, "err"); $("sd_lb").checked = !$("sd_lb").checked; } };
      if ($("sd_em")) $("sd_em").onclick = function () { changeEmail(p); };
      if ($("sd_pw")) $("sd_pw").onclick = function () { setPassword(p); };
      if ($("sd_sus")) $("sd_sus").onclick = function () { suspend(p); };
      if ($("sd_unsus")) $("sd_unsus").onclick = async function () { try { await rpc("student_set_suspended", { p_student: p.id, p_on: false }); T("Account restored", "ok"); reopen(); } catch (e) { T(e.message, "err"); } };
      if ($("sd_del")) $("sd_del").onclick = function () { del(p); };
    }

    function sub(title, bodyHtml, foot, onReady) {
      var m = modal({ title: title, body: bodyHtml, foot: foot });
      var x = m.querySelector("[data-x]"); if (x) x.onclick = m.close;
      onReady && onReady(m); return m;
    }
    function message(p) {
      sub("Message " + (p.name || "student"), '<p class="muted" style="margin:0">It appears in the student\'s notification bell.</p><div class="field"><label>Title</label><input id="mg_t" placeholder="Your payment has been confirmed"></div><div class="field"><label>Message</label><textarea id="mg_b"></textarea></div>',
        '<button class="btn ghost" data-x>Cancel</button><button class="btn hi" id="mg_go">Send</button>',
        function (m) { $("mg_go").onclick = async function () { try { await rpc("student_message", { p_student: p.id, p_title: $("mg_t").value, p_body: $("mg_b").value }); m.close(); T("Message sent", "ok"); } catch (e) { T(e.message, "err"); } }; });
    }
    function changeEmail(p) {
      sub("Change login email", '<p class="muted" style="margin:0">This is the email the student signs in with. Use it to fix a typing mistake. Tell the student the new address afterwards.</p><div class="field"><label>Current email</label><input value="' + E(p.email || "") + '" disabled></div><div class="field"><label>New email</label><input id="ce_e" type="email" placeholder="student@email.com"></div>',
        '<button class="btn ghost" data-x>Cancel</button><button class="btn hi" id="ce_go">Change email</button>',
        function (m) { $("ce_go").onclick = async function () { try { await rpc("student_set_email", { p_student: p.id, p_email: $("ce_e").value }); m.close(); T("Login email changed", "ok"); reopen(); } catch (e) { T(e.message, "err"); } }; });
    }
    function setPassword(p) {
      sub("Set a temporary password", '<p class="muted" style="margin:0">For a student who cannot reset it themselves. Give them the password and ask them to change it after signing in.</p><div class="field"><label>New password (8 or more characters)</label><div class="row"><input id="pw_p" style="flex:1;min-width:160px" placeholder="Type one, or make one"><button class="btn sec sm" id="pw_mk">Make one</button></div></div>',
        '<button class="btn ghost" data-x>Cancel</button><button class="btn hi" id="pw_go">Set password</button>',
        function (m) {
          $("pw_mk").onclick = function () { var c = "abcdefghjkmnpqrstuvwxyz23456789", o = ""; for (var i = 0; i < 10; i++) o += c[Math.floor(Math.random() * c.length)]; $("pw_p").value = o; };
          $("pw_go").onclick = async function () { var pw = $("pw_p").value; try { await rpc("student_set_password", { p_student: p.id, p_password: pw }); m.close(); T("Password set. Tell the student: " + pw, "ok"); } catch (e) { T(e.message, "err"); } };
        });
    }
    function suspend(p) {
      sub("Suspend account", '<p class="muted" style="margin:0">The student is signed out of lessons and tests until you restore the account. Their data is kept.</p><div class="field"><label>Reason (only staff see this)</label><input id="su_r" placeholder="e.g. Payment dispute"></div>',
        '<button class="btn ghost" data-x>Cancel</button><button class="btn danger" id="su_go">Suspend</button>',
        function (m) { $("su_go").onclick = async function () { try { await rpc("student_set_suspended", { p_student: p.id, p_on: true, p_reason: $("su_r").value }); m.close(); T("Account suspended", "ok"); reopen(); } catch (e) { T(e.message, "err"); } }; });
    }
    function del(p) {
      sub("Delete account", '<p style="margin:0">This permanently removes <b>' + E(p.name || p.email) + '</b> and all their progress, payments and scores. It cannot be undone.</p><div class="field"><label>Type DELETE to confirm</label><input id="de_c"></div>',
        '<button class="btn ghost" data-x>Cancel</button><button class="btn danger" id="de_go">Delete forever</button>',
        function (m) { $("de_go").onclick = async function () { if ($("de_c").value.trim() !== "DELETE") return T("Type DELETE to confirm", "err"); try { await rpc("student_delete", { p_student: p.id }); m.close(); if (ov) ov.close(); T("Account deleted", "ok"); } catch (e) { T(e.message, "err"); } }; });
    }

    function tAccess() {
      var p = cur.profile, have = {}; cur.courses.forEach(function (c) { have[c.course_id] = 1; });
      $("sd_b").innerHTML = (cur.courses.length ? cur.courses.map(function (c) {
        var on = c.access_until && new Date(c.access_until) > new Date();
        return '<div class="item"><div class="row"><span class="grow"><b>' + E(c.name) + '</b><div class="muted">Registered ' + D(c.since) + " · " + (c.access_until ? (on ? "Access until " : "Ended ") + D(c.access_until) : "No paid time yet") + '</div></span><span class="tag ' + (on ? "g" : "y") + '">' + (on ? "Active" : "Not active") + "</span></div>" +
          '<div class="row" style="margin-top:8px"><button class="btn sm sec" data-add="' + c.course_id + '" data-d="30">+30 days</button><button class="btn sm sec" data-add="' + c.course_id + '" data-d="90">+90 days</button><button class="btn sm ghost" data-custom="' + c.course_id + '">Custom days</button><button class="btn sm danger" data-end="' + c.course_id + '">End access</button><button class="btn sm ghost" data-rm="' + c.course_id + '">Remove course</button></div>' +
          '<div class="row" style="margin-top:8px"><input type="date" id="exp_' + c.course_id + '" value="' + (c.access_until ? new Date(c.access_until).toISOString().slice(0, 10) : "") + '" style="max-width:170px" aria-label="Access end date"><button class="btn sm sec" data-setexp="' + c.course_id + '">Set end date</button><button class="btn sm ghost" data-chg="' + c.course_id + '">Change course</button></div></div>';
      }).join("") : '<div class="empty">This student has not chosen a course yet.</div>') +
        '<div class="sec">Add a course</div><div class="row"><select id="ac_c" style="flex:1;min-width:180px"><option value="">Choose a course</option>' + S.courses.filter(function (c) { return !have[c.id]; }).map(function (c) { return '<option value="' + c.id + '">' + E(c.name) + "</option>"; }).join("") + '</select><input id="ac_d" type="number" min="1" value="30" style="width:90px" aria-label="Days"><button class="btn hi" id="ac_go">Add</button></div>';
      var give = async function (cid, days) { try { var r = await rpc("student_set_access", { p_student: p.id, p_course: +cid, p_days: +days }); T("Access now runs until " + D(r), "ok"); reopen(); } catch (e) { T(e.message, "err"); } };
      $("sd_b").onclick = function (e) {
        var b = e.target.closest("button"); if (!b) return;
        if (b.dataset.setexp) { var dv = $("exp_" + b.dataset.setexp).value; if (!dv) return T("Choose a date first", "err"); rpc("student_set_expiry", { p_student: p.id, p_course: +b.dataset.setexp, p_until: dv }).then(function (r) { T("Access now ends on " + D(r), "ok"); reopen(); }).catch(function (er) { T(er.message, "err"); }); return; }
        if (b.dataset.chg) { var fromC = +b.dataset.chg; sub("Change course", '<p class="muted" style="margin:0">Moves the student to a different course and keeps their access time. Use it if they picked the wrong one.</p><div class="field"><label>New course</label><select id="cc_c"><option value="">Choose a course</option>' + S.courses.filter(function (c) { return !have[c.id]; }).map(function (c) { return '<option value="' + c.id + '">' + E(c.name) + "</option>"; }).join("") + '</select></div>', '<button class="btn ghost" data-x>Cancel</button><button class="btn hi" id="cc_go">Change course</button>', function (m) { $("cc_go").onclick = async function () { if (!$("cc_c").value) return T("Choose a course", "err"); try { await rpc("student_change_course", { p_student: p.id, p_from: fromC, p_to: +$("cc_c").value }); m.close(); T("Course changed", "ok"); reopen(); } catch (er) { T(er.message, "err"); } }; }); return; }
        if (b.dataset.add) give(b.dataset.add, b.dataset.d);
        else if (b.dataset.custom) sub("Add days", '<div class="field"><label>How many days?</label><input id="cd_d" type="number" min="1" value="30"></div>', '<button class="btn ghost" data-x>Cancel</button><button class="btn hi" id="cd_go">Add days</button>', function (m) { $("cd_go").onclick = function () { m.close(); give(b.dataset.custom, $("cd_d").value); }; });
        else if (b.dataset.end) sub("End access", '<p style="margin:0">Access to this course stops now. The student keeps their account and progress.</p>', '<button class="btn ghost" data-x>Cancel</button><button class="btn danger" id="en_go">End access</button>', function (m) { $("en_go").onclick = async function () { try { await rpc("student_end_access", { p_student: p.id, p_course: +b.dataset.end }); m.close(); T("Access ended", "ok"); reopen(); } catch (er) { T(er.message, "err"); } }; });
        else if (b.dataset.rm) sub("Remove course", '<p style="margin:0">The course is removed from this student. Use this if they picked the wrong one.</p>', '<button class="btn ghost" data-x>Cancel</button><button class="btn danger" id="rm_go">Remove</button>', function (m) { $("rm_go").onclick = async function () { try { await rpc("student_remove_course", { p_student: p.id, p_course: +b.dataset.rm }); m.close(); T("Course removed", "ok"); reopen(); } catch (er) { T(er.message, "err"); } }; });
        else if (b.id === "ac_go") { if (!$("ac_c").value) return T("Choose a course", "err"); give($("ac_c").value, $("ac_d").value); }
      };
    }

    function tPay() {
      $("sd_b").innerHTML = kv([["Total paid", "₦" + Number(cur.paid_total || 0).toLocaleString()], ["Free days earned", cur.free_days + " days"]]) +
        '<div class="sec">Payments</div>' + (cur.payments.length ? '<div style="overflow-x:auto"><table class="tbl"><tr><th>Date</th><th>Amount</th><th>Months</th><th>Status</th><th>Reference</th></tr>' +
          cur.payments.map(function (y) { return "<tr><td>" + D(y.created_at) + "</td><td>₦" + Number(y.naira).toLocaleString() + "</td><td>" + y.months + '</td><td><span class="tag ' + (y.status === "success" ? "g" : y.status === "failed" ? "r" : "y") + '">' + E(y.status) + '</span></td><td class="muted">' + E(y.reference) + "</td></tr>"; }).join("") + "</table></div>" : '<div class="empty">No payments yet.</div>') +
        '<div class="sec">Free-day history</div>' + (cur.free_log.length ? cur.free_log.map(function (f) { return '<div class="item row"><span class="grow">' + E(f.reason) + '</span><span class="tag g">+' + f.days + ' days</span><span class="muted">' + D(f.at) + "</span></div>"; }).join("") : '<div class="muted">None yet.</div>');
    }

    function tProg() {
      var t = cur.tests;
      $("sd_b").innerHTML = kv([["Tests taken", t.count], ["Average score", t.avg_percent == null ? "-" : t.avg_percent + "%"], ["Lessons completed", cur.lessons_done], ["Friends referred", cur.referrals.made + " (" + cur.referrals.reward_days + " bonus days)"]]) +
        '<div class="sec">Recent tests</div>' + (t.recent.length ? t.recent.map(function (x) { var pc = x.total ? Math.round(100 * x.score / x.total) : 0; return '<div class="item row"><span class="grow"><b>' + E(x.title || "Test") + '</b><div class="muted">' + D(x.at) + " · " + E(x.mode || "") + '</div></span><span class="tag ' + (pc >= 60 ? "g" : pc >= 40 ? "y" : "r") + '">' + x.score + "/" + x.total + " · " + pc + "%</span></div>"; }).join("") : '<div class="empty">No completed tests yet.</div>');
    }

    function tNotes() {
      $("sd_b").innerHTML = '<p class="muted" style="margin:0 0 6px">Private notes. Only staff with student access can see them.</p><div class="field"><textarea id="nt_t" placeholder="e.g. Paid by transfer, confirmed with receipt"></textarea></div><button class="btn" id="nt_go">Add note</button>' +
        '<div class="sec">History</div>' + (cur.notes.length ? cur.notes.map(function (n) { return '<div class="item"><div style="white-space:pre-wrap">' + E(n.note) + '</div><div class="row" style="margin-top:6px"><span class="muted grow">' + E(n.by || "Staff") + " · " + DT(n.at) + '</span><button class="btn sm ghost" data-dn="' + n.id + '">Delete</button></div></div>'; }).join("") : '<div class="muted">No notes yet.</div>');
      $("nt_go").onclick = async function () { try { await rpc("student_add_note", { p_student: cur.profile.id, p_note: $("nt_t").value }); T("Note added", "ok"); reopen(); } catch (e) { T(e.message, "err"); } };
      $("sd_b").onclick = async function (e) { var b = e.target.closest("[data-dn]"); if (!b) return; try { await rpc("student_delete_note", { p_note: +b.dataset.dn }); reopen(); } catch (er) { T(er.message, "err"); } };
    }

    /* ---------- start ---------- */
    frame(); drawKpis();
    db.from("courses").select("id,name").order("name").then(function (r) {
      S.courses = r.data || [];
      $("sm_c").innerHTML = '<option value="">All courses</option>' + S.courses.map(function (c) { return '<option value="' + c.id + '">' + E(c.name) + "</option>"; }).join("");
    });
    refreshAll();
    return {};
  }
};
