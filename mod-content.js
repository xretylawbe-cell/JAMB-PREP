/* mod-content.js: the Content area, organised like the students' Learn pages.
   Subjects > Topics > Subtopics (lessons with pages) and Questions. One level at a time. */
window.Mods = window.Mods || {};
Mods.content = {
html: '<div id="ct"></div>',
css: ".mod-content .objs{background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px 14px;margin:8px 0}.mod-content .objs summary{cursor:pointer;font-weight:700;color:var(--ink)}.mod-content .objs ul{margin:8px 0 2px;padding-left:20px;font-size:14px}" +
 ".mod-content .crumbs{margin-bottom:10px;color:var(--mut);font-size:14px}" +
 ".mod-content .link{background:none;border:0;color:var(--ink);font-weight:700;text-decoration:underline;padding:0;cursor:pointer}" +
 ".mod-content .rowx{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:6px}" +
 ".mod-content .sgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px;margin-top:12px}" +
 ".mod-content .scard{background:#fff;border:1px solid var(--line);border-radius:16px;padding:14px;text-align:left;display:flex;flex-direction:column;gap:6px;color:inherit;cursor:pointer}" +
 ".mod-content .scard .ico{font-size:28px}.mod-content .scard:hover,.mod-content .rowmain:hover{opacity:.85}" +
 ".mod-content .chips i{font-style:normal;background:#eef0f6;border-radius:12px;padding:2px 8px;font-size:12px;margin:2px 4px 0 0;display:inline-block;color:#4e4570}" +
 ".mod-content .rowmain{flex:1;min-width:150px;text-align:left;background:none;color:inherit;padding:2px 0;font:inherit;border:0;cursor:pointer}" +
 ".mod-content .hdr{background:var(--ink);color:#fff;border-radius:16px;padding:16px;margin-bottom:12px}.mod-content .hdr .chips i{background:#ffffff26;color:#fff}.mod-content .hdr .muted{color:#d9ccf7}" +
 ".mod-content h3.sec{margin:20px 0 8px}.mod-content .toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}.mod-content .toolbar input,.mod-content .toolbar select{width:auto;flex:1;min-width:140px}" +
 ".mod-content .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.mod-content .empty{text-align:center;color:var(--mut);padding:20px}.mod-content .qtext{overflow-wrap:anywhere}",
mount: function (db, user) {
  if (!document.getElementById("css-content")) {
    var __s = document.createElement("style"); __s.id = "css-content"; __s.textContent = Mods.content.css; document.head.appendChild(__s);
  }
  var $ = function (i) { return document.getElementById(i); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var root = $("ct"), S = { subject: null, topic: null, lesson: null, topics: [], lessons: [], view: "subjects" }, SUB = {}, QS = { page: 0, total: 0, items: [], q: "", filter: "all" }, PG = { rows: [], e: null }, qe = {}, st;
  var NOTOPIC = { id: null, name: "No topic yet" }, PAGE = 30;
  var FIELDS = {
    subject: [["name", "Name", "text", 1], ["slug", "Short name (letters only, like biology)", "text", 1], ["description", "Description", "area"], ["icon", "Icon (one emoji)", "text"], ["sort_order", "Order", "num"], ["is_published", "Visible to students", "chk"], ["visible_to_all", "Show to EVERY student (leave off so only students of a course that includes it see it)", "chk"]],
    topic: [["name", "Name", "text", 1], ["description", "Description", "area"], ["objectives", "Objectives (one per line: what a candidate should be able to do)", "area"], ["sort_order", "Order", "num"], ["is_published", "Visible to students", "chk"]],
    lesson: [["title", "Title", "text", 1], ["summary", "Short summary", "text"], ["lesson_type", "Type", "opt:written,audio,video"], ["written_content", "Notes (optional text)", "area"], ["audio_url", "Audio link (https)", "text"], ["video_url", "Video link (https)", "text"], ["duration_minutes", "Minutes", "num"], ["sort_order", "Order", "num"], ["is_published", "Visible to students", "chk"]]
  };
  var TABLE = { subject: "subjects", topic: "topics", lesson: "lessons" };

  function msg(t, k) { var e = $("ctmsg"); if (e) e.innerHTML = t ? '<div class="note ' + (k || "") + '">' + esc(t) + "</div>" : ""; }
  function fatal(t) { root.innerHTML = '<div class="note err">' + esc(t) + "</div>"; }
  function friendly(err) { return err && err.code === "23503" ? "This is linked to other content or to students' results, so it cannot be deleted. Hide it instead." : (err && err.message) || "Something went wrong."; }
  function crumbs(upto) {
    var p = [["Content", "subjects"]];
    if (S.subject && upto !== "subjects") p.push([S.subject.name, "subject"]);
    if (S.topic && (upto === "topic" || upto === "lesson")) p.push([S.topic.name, "topic"]);
    if (S.lesson && upto === "lesson") p.push([S.lesson.title, null]);
    return '<div class="crumbs">' + p.map(function (x, i) { return i === p.length - 1 ? "<b>" + esc(x[0]) + "</b>" : '<button class="link" data-nav="' + x[1] + '">' + esc(x[0]) + "</button>"; }).join(" › ") + "</div>";
  }
  var chip = function (n, w) { return "<i>" + n + " " + w + (n === 1 ? "" : "s") + "</i>"; };
  function refresh() { if (S.view === "subjects") showSubjects(); else if (S.view === "subject") showSubject(S.subject.id); else if (S.view === "topic") showTopic(S.topic.id); else showLesson(S.lesson.id); }
  function studio(mode) { window.StudioPreset = { mode: mode, subject_id: S.subject && S.subject.id, topic_id: S.topic && S.topic.id }; if (window.dashGo) window.dashGo("studio"); }
  async function reorder(table, ids, i, j) {
    var o = ids.slice(), t = o[i]; o[i] = o[j]; o[j] = t;
    for (var k = 0; k < o.length; k++) await db.from(table).update({ sort_order: k + 1 }).eq("id", o[k]);
  }

  /* ---------- generic form for subject / topic / lesson ---------- */
  function fld(k, l, t, v) {
    var id = "x_" + k;
    if (t === "chk") return '<label class="chk"><input type="checkbox" id="' + id + '" ' + (v ? "checked" : "") + ">" + l + "</label>";
    if (t === "area") return '<div class="field"><label>' + l + '</label><textarea id="' + id + '">' + esc(v) + "</textarea></div>";
    if (t.indexOf("opt:") === 0) {
      var o = t.slice(4).split(","); if (v && o.indexOf(String(v)) < 0) o.unshift(v);
      return '<div class="field"><label>' + l + '</label><select id="' + id + '">' + o.map(function (x) { return '<option value="' + esc(x) + '" ' + (String(x) === String(v) ? "selected" : "") + ">" + esc(x) + "</option>"; }).join("") + "</select></div>";
    }
    return '<div class="field"><label>' + l + '</label><input id="' + id + '" type="' + (t === "num" ? "number" : "text") + '" value="' + esc(v) + '"></div>';
  }
  function showForm(kind, row, defaults) {
    S.form = { kind: kind, row: row, parent: (defaults && defaults.parent_id) || null };
    var f = FIELDS[kind], d = defaults || {};
    $("ctform").innerHTML = '<div class="card"><h3>' + (row ? "Edit" : "New") + " " + kind + "</h3>" + f.map(function (x) {
      var v = row ? row[x[0]] : (x[0] in d ? d[x[0]] : (x[2] === "chk" ? true : ""));
      return fld(x[0], x[1], x[2], v);
    }).join("") + '<div class="actions"><button class="btn hi" data-act="save-form">Save</button><button class="btn sec" data-act="cancel-form">Cancel</button></div><div id="ctfm"></div></div>';
    $("ctform").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function saveForm() {
    var kind = S.form.kind, row = S.form.row, r = {}, i, x, e, v, bad = null;
    FIELDS[kind].forEach(function (f) {
      e = $("x_" + f[0]); v = f[2] === "chk" ? e.checked : e.value.trim();
      if (f[2] === "num") v = v === "" ? null : +v; else if (v === "") v = null;
      if (f[3] && (v === null || v === "")) bad = f[1] + " is required.";
      r[f[0]] = v;
    });
    var ctfm = function (t, k) { $("ctfm").innerHTML = '<div class="note ' + k + '">' + esc(t) + "</div>"; };
    if (bad) return ctfm(bad, "err");
    if (kind === "lesson") for (i = 0; i < 2; i++) { x = ["audio_url", "video_url"][i]; if (r[x] && !/^https:\/\//i.test(r[x])) return ctfm("Links must start with https://", "err"); }
    if (kind === "topic" && !row) r.subject_id = S.subject.id;
    if (kind === "lesson" && !row) { r.topic_id = S.topic.id; if (S.form.parent) r.parent_id = S.form.parent; }
    var res = await (row ? db.from(TABLE[kind]).update(r).eq("id", row.id) : db.from(TABLE[kind]).insert(r));
    if (res.error) return ctfm(res.error.message, "err");
    S.form = null;
    if (kind === "subject" && S.subject && row) S.subject = Object.assign({}, S.subject, r);
    if (kind === "topic" && row && S.topic) S.topic = Object.assign({}, S.topic, r);
    if (kind === "lesson" && row && S.lesson) S.lesson = Object.assign({}, S.lesson, r);
    refresh();
  }

  /* ---------- level 1: subjects ---------- */
  async function showSubjects() {
    S.view = "subjects"; S.subject = S.topic = S.lesson = null; root.innerHTML = '<p class="muted">Loading...</p>';
    var r = await db.rpc("content_overview"); if (r.error) return fatal(r.error.message + " (Run migration 015 if this is the first time.)");
    SUB = {}; (r.data || []).forEach(function (s) { SUB[s.id] = s; });
    root.innerHTML = crumbs("subjects") + '<div class="rowx"><h2>Content</h2><button class="btn hi" data-act="new-subject">+ New subject</button></div><p class="muted">Tap a subject to open its topics, subtopics and questions.</p><div id="ctform"></div><div id="ctmsg"></div>' +
      ((r.data || []).length ? '<div class="sgrid">' + r.data.map(function (s) {
        return '<button class="scard" data-os="' + s.id + '"><span class="ico">' + esc(s.icon || "📘") + "</span><b>" + esc(s.name) + "</b>" + (s.is_published ? "" : '<span class="tag r">Hidden</span>') +
          '<span class="chips">' + chip(s.topics, "topic") + chip(s.lessons, "subtopic") + chip(s.questions, "question") + (s.hidden ? "<i>" + s.hidden + " hidden</i>" : "") + "</span></button>";
      }).join("") + "</div>" : '<div class="empty">No subjects yet. Tap + New subject.</div>');
  }

  /* ---------- level 2: one subject and its topics ---------- */
  async function showSubject(id) {
    S.view = "subject"; S.topic = S.lesson = null; root.innerHTML = '<p class="muted">Loading...</p>';
    var o = await db.rpc("content_overview"); SUB = {}; (o.data || []).forEach(function (s) { SUB[s.id] = s; });
    var r = await db.rpc("subject_overview", { p_subject: id }); if (r.error) return fatal(r.error.message);
    var sj = SUB[id]; if (!sj) return showSubjects();
    S.subject = Object.assign({}, sj);
    S.topics = r.data.topics || []; var nt = r.data.no_topic || { questions: 0, hidden: 0 };
    var hidden = S.topics.reduce(function (a, t) { return a + t.hidden; }, 0) + nt.hidden;
    root.innerHTML = crumbs("subject") + '<div class="hdr"><div class="rowx"><span style="font-size:32px">' + esc(S.subject.icon || "📘") + '</span><h2 style="flex:1;margin:0 10px">' + esc(S.subject.name) + "</h2>" + (S.subject.is_published ? "" : '<span class="tag r">Hidden</span>') + "</div>" +
      '<div class="muted">' + esc(S.subject.description || "") + '</div><div class="chips" style="margin-top:8px">' + chip(S.topics.length, "topic") + chip(S.topics.reduce(function (a, t) { return a + t.lessons; }, 0), "subtopic") + chip(S.topics.reduce(function (a, t) { return a + t.questions; }, 0) + nt.questions, "question") + (hidden ? "<i>" + hidden + " hidden</i>" : "") + "</div>" +
      '<div class="actions"><button class="btn sec" data-act="edit-subject">Edit</button><button class="btn sec" data-act="toggle-subject">' + (S.subject.is_published ? "Hide from students" : "Show to students") + '</button><button class="btn sec" data-act="del-subject">Delete</button></div></div>' +
      '<div class="actions" style="margin:0 0 10px"><button class="btn hi" data-act="studio-q">✨ Make questions</button>' + (hidden ? '<button class="btn" data-act="publish-subject">Publish ' + hidden + " hidden questions</button>" : "") + "</div>" +
      '<div id="ctform"></div><div id="ctmsg"></div><div class="rowx"><h3 class="sec" style="margin:8px 0">Topics</h3><button class="btn hi" data-act="new-topic">+ New topic</button></div>' +
      (S.topics.map(function (t, i) {
        return '<div class="item row"><button class="rowmain" data-ot="' + t.id + '"><b>' + esc(t.name) + "</b> " + (t.is_published ? "" : '<span class="tag r">Hidden</span>') + '<div class="chips">' + chip(t.lessons, "subtopic") + chip(t.questions, "question") + (t.hidden ? "<i>" + t.hidden + " hidden</i>" : "") + "</div></button>" +
          '<button class="btn sec" data-mv="topic" data-i="' + i + '" data-d="-1" aria-label="Move up">↑</button><button class="btn sec" data-mv="topic" data-i="' + i + '" data-d="1" aria-label="Move down">↓</button></div>';
      }).join("") || '<div class="empty">No topics yet. Tap + New topic.</div>') +
      (nt.questions ? '<div class="item row"><button class="rowmain" data-ot="none"><b>No topic yet</b><div class="chips">' + chip(nt.questions, "question") + (nt.hidden ? "<i>" + nt.hidden + " hidden</i>" : "") + "</div></button></div>" : "");
  }

  /* ---------- level 3: one topic: subtopics and questions ---------- */
  async function showTopic(id) {
    S.view = "topic"; S.lesson = null; root.innerHTML = '<p class="muted">Loading...</p>';
    var t = id === null ? NOTOPIC : S.topics.filter(function (x) { return x.id === id; })[0];
    if (!t) return showSubject(S.subject.id);
    S.topic = t; var lessons = [], pc = {};
    if (id !== null) {
      var lr = await db.from("lessons").select("id,title,summary,is_published,sort_order,lesson_type,duration_minutes,parent_id").eq("topic_id", id).order("sort_order");
      var allL = lr.data || [], ids0 = {}; allL.forEach(function (l) { ids0[l.id] = 1; }); S.subs = {};
      lessons = allL.filter(function (l) { return !l.parent_id || !ids0[l.parent_id]; });
      allL.filter(function (l) { return l.parent_id && ids0[l.parent_id]; }).forEach(function (l) { (S.subs[l.parent_id] = S.subs[l.parent_id] || []).push(l); });
      if (allL.length) { var pr = await db.from("lesson_pages").select("lesson_id").in("lesson_id", allL.map(function (l) { return l.id; })); (pr.data || []).forEach(function (p) { pc[p.lesson_id] = (pc[p.lesson_id] || 0) + 1; }); }
    }
    S.lessons = lessons; QS = { page: 0, total: 0, items: [], q: "", filter: "all" };
    root.innerHTML = crumbs("topic") + '<div class="hdr"><div class="rowx"><h2 style="margin:0">' + esc(t.name) + "</h2>" + (t.is_published === false ? '<span class="tag r">Hidden</span>' : "") + "</div>" +
      (id !== null ? '<div class="muted">' + esc(t.description || "") + '</div>' + (t.objectives ? '<details class="objs"><summary>Objectives (' + t.objectives.split("\n").filter(Boolean).length + ')</summary><ul>' + t.objectives.split("\n").filter(Boolean).map(function (o) { return "<li>" + esc(o) + "</li>"; }).join("") + "</ul></details>" : "") + '<div class="actions"><button class="btn sec" data-act="edit-topic">Edit</button><button class="btn sec" data-act="toggle-topic">' + (t.is_published ? "Hide from students" : "Show to students") + '</button><button class="btn sec" data-act="del-topic">Delete</button></div>' : '<div class="muted">Questions that are not in a topic yet. Open one and choose a topic to move it.</div>') + "</div>" +
      '<div class="actions" style="margin:0 0 10px">' + (id !== null ? '<button class="btn hi" data-act="studio-q">✨ Make questions here</button><button class="btn hi" data-act="studio-l">✨ Draft a lesson here</button>' : "") + '<button class="btn" data-act="publish-topic">Publish hidden questions here</button></div><div id="ctform"></div><div id="ctmsg"></div>' +
      (id !== null ? '<div class="rowx"><h3 class="sec" style="margin:8px 0">Subtopics and sub-subtopics</h3><button class="btn hi" data-act="new-lesson">+ New subtopic</button></div>' +
        (lessons.map(function (l, i) {
          return '<div class="item row"><button class="rowmain" data-ol="' + l.id + '"><b>' + esc(l.title) + "</b> " + (l.is_published ? "" : '<span class="tag r">Hidden</span>') + '<div class="chips">' + chip(pc[l.id] || 0, "page") + (l.duration_minutes ? "<i>" + l.duration_minutes + " min</i>" : "") + "</div></button>" +
            '<button class="btn sec" data-mv="lesson" data-i="' + i + '" data-d="-1" aria-label="Move up">↑</button><button class="btn sec" data-mv="lesson" data-i="' + i + '" data-d="1" aria-label="Move down">↓</button><button class="btn sec" data-act="new-sub" data-p="' + l.id + '">+ Sub</button><button class="btn sec" data-wl="' + l.id + '">✨ Write</button></div>' +
            ((S.subs[l.id] || []).map(function (c) {
              return '<div class="item row" style="margin-left:22px;border-left:4px solid var(--hi)"><button class="rowmain" data-ol="' + c.id + '"><b>' + esc(c.title) + "</b> " + (c.is_published ? "" : '<span class="tag r">Hidden</span>') + '<div class="chips">' + chip(pc[c.id] || 0, "page") + '</div></button><button class="btn sec" data-wl="' + c.id + '">✨ Write</button></div>';
            }).join(""));
        }).join("") || '<div class="empty">No subtopics yet.</div>') : "") +
      '<div class="rowx"><h3 class="sec" style="margin:14px 0 8px">Questions</h3><button class="btn hi" data-act="new-q">+ New question</button></div>' +
      '<div class="toolbar"><input id="qsearch" placeholder="Search questions"><select id="qfilter"><option value="all">All</option><option value="hidden">Hidden only</option><option value="shown">Published only</option></select></div><div id="qlist"></div><div id="qmore" class="actions"></div>';
    loadQuestions(true);
  }
  async function loadQuestions(reset) {
    if (reset) { QS.page = 0; QS.items = []; }
    var q = db.from("questions").select("id,question_text,is_published,question_year,difficulty", { count: "exact" }).eq("subject_id", S.subject.id);
    q = S.topic.id === null ? q.is("topic_id", null) : q.eq("topic_id", S.topic.id);
    if (QS.q) q = q.ilike("question_text", "%" + QS.q + "%");
    if (QS.filter === "hidden") q = q.eq("is_published", false); else if (QS.filter === "shown") q = q.eq("is_published", true);
    var r = await q.order("id", { ascending: false }).range(QS.page * PAGE, QS.page * PAGE + PAGE - 1);
    if (!$("qlist")) return;
    if (r.error) { $("qlist").innerHTML = '<div class="note err">' + esc(r.error.message) + "</div>"; return; }
    QS.total = r.count || 0; QS.items = QS.items.concat(r.data || []); drawQuestions();
  }
  function drawQuestions() {
    var el = $("qlist"); if (!el) return;
    el.innerHTML = QS.items.map(function (x) {
      return '<div class="item row"><span class="qtext" style="flex:1;min-width:160px">' + esc((x.question_text || "").slice(0, 130)) + (x.is_published ? "" : ' <span class="tag r">Hidden</span>') + (x.question_year ? ' <span class="tag">' + x.question_year + "</span>" : "") + "</span>" +
        '<button class="btn sec" data-qe="' + x.id + '">Edit</button><button class="btn sec" data-qt="' + x.id + '">' + (x.is_published ? "Hide" : "Show") + '</button><button class="btn sec" data-qd="' + x.id + '">Delete</button></div>';
    }).join("") || '<div class="empty">No questions here yet.</div>';
    $("qmore").innerHTML = QS.items.length < QS.total ? '<button class="btn sec" data-act="more-q">Load more (' + (QS.total - QS.items.length) + " left)</button>" : (QS.total ? '<span class="muted">' + QS.total + " question" + (QS.total === 1 ? "" : "s") + "</span>" : "");
  }

  /* ---------- the question editor ---------- */
  async function openQ(id) {
    var r = null, o = [], a = null;
    if (id) {
      var got = await Promise.all([db.from("questions").select("*").eq("id", id).maybeSingle(), db.from("question_options").select("*").eq("question_id", id), db.from("question_answers").select("*").eq("question_id", id).maybeSingle()]);
      r = got[0].data; o = got[1].data || []; a = got[2].data;
    }
    qe = { r: r, opts: {} }; o.forEach(function (z) { qe.opts[z.option_label] = z; });
    var cor = a ? (o.filter(function (z) { return z.id === a.correct_option_id; })[0] || {}).option_label : "";
    var cur = r ? r.topic_id : S.topic.id;
    $("ctform").innerHTML = '<div class="card"><h3>' + (r ? "Edit" : "New") + " question</h3>" +
      '<div class="field"><label>Topic</label><select id="x_topic_id"><option value="">None yet</option>' + S.topics.map(function (t) { return '<option value="' + t.id + '" ' + (t.id === cur ? "selected" : "") + ">" + esc(t.name) + "</option>"; }).join("") + "</select></div>" +
      '<div class="field"><label>Question</label><textarea id="x_question_text">' + esc(r ? r.question_text : "") + "</textarea></div>" +
      '<label style="font-size:13px;font-weight:700">Options (tick the correct one)</label>' + ["A", "B", "C", "D"].map(function (l) { return '<label class="chk"><input type="radio" name="corr" value="' + l + '" ' + (cor === l ? "checked" : "") + "><b>" + l + '</b><input type="text" id="o_' + l + '" value="' + esc(qe.opts[l] ? qe.opts[l].option_text : "") + '" placeholder="Option ' + l + '" style="border:0;padding:4px"></label>'; }).join("") +
      '<div class="field"><label>Explanation shown after the test</label><textarea id="x_explanation">' + esc(a ? a.explanation : "") + "</textarea></div>" +
      '<div class="field"><label>Year (only for real past questions)</label><input id="x_question_year" type="number" value="' + esc(r && r.question_year ? r.question_year : "") + '"></div>' +
      '<div class="field"><label>Difficulty</label><select id="x_difficulty">' + ["easy", "medium", "hard"].map(function (d) { return "<option " + ((r ? r.difficulty : "medium") === d ? "selected" : "") + ">" + d + "</option>"; }).join("") + "</select></div>" +
      '<label class="chk"><input type="checkbox" id="x_is_published" ' + (r ? (r.is_published ? "checked" : "") : "checked") + ">Visible in tests</label>" +
      '<div class="actions"><button class="btn hi" data-act="save-q">Save question</button><button class="btn sec" data-act="cancel-form">Cancel</button></div><div id="ctfm"></div></div>';
    $("ctform").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  async function saveQ() {
    var g = function (k) { return $("x_" + k).value.trim(); }, lab = ["A", "B", "C", "D"], tx = {}, ctfm = function (t) { $("ctfm").innerHTML = '<div class="note err">' + esc(t) + "</div>"; };
    lab.forEach(function (l) { tx[l] = $("o_" + l).value.trim(); });
    var cs = document.querySelector("input[name=corr]:checked"), cor = cs && cs.value;
    if (!g("question_text")) return ctfm("Write the question first.");
    if (lab.filter(function (l) { return tx[l]; }).length < 2) return ctfm("Add at least two options.");
    if (!cor || !tx[cor]) return ctfm("Tick the correct option, and fill it in.");
    var q = { subject_id: S.subject.id, topic_id: +g("topic_id") || null, question_text: g("question_text"), question_year: g("question_year") ? +g("question_year") : null, difficulty: g("difficulty"), is_published: $("x_is_published").checked };
    var id = qe.r && qe.r.id, e;
    if (id) e = (await db.from("questions").update(q).eq("id", id)).error; else { var ins = await db.from("questions").insert(q).select("id").single(); e = ins.error; id = ins.data && ins.data.id; }
    if (e) return ctfm(e.message);
    var ids = {}, i, l, ex, r2;
    for (i = 0; i < 4; i++) {
      l = lab[i]; if (!tx[l]) continue; ex = qe.opts[l];
      if (ex) { r2 = await db.from("question_options").update({ option_text: tx[l] }).eq("id", ex.id); if (r2.error) return ctfm(r2.error.message); ids[l] = ex.id; }
      else { r2 = await db.from("question_options").insert({ question_id: id, option_label: l, option_text: tx[l] }).select("id").single(); if (r2.error) return ctfm(r2.error.message); ids[l] = r2.data.id; }
    }
    r2 = await db.from("question_answers").upsert({ question_id: id, correct_option_id: ids[cor], explanation: g("explanation") || null }, { onConflict: "question_id" });
    if (r2.error) return ctfm(r2.error.message);
    for (i = 0; i < 4; i++) { l = lab[i]; ex = qe.opts[l]; if (ex && !tx[l]) await db.from("question_options").delete().eq("id", ex.id); }
    $("ctform").innerHTML = ""; refresh();
  }

  /* ---------- level 4: one subtopic and its pages ---------- */
  async function showLesson(id) {
    S.view = "lesson"; root.innerHTML = '<p class="muted">Loading...</p>';
    var got = await Promise.all([db.from("lessons").select("*").eq("id", id).maybeSingle(), db.from("lesson_pages").select("*").eq("lesson_id", id).order("position").order("id")]);
    if (!got[0].data) return showTopic(S.topic.id);
    S.lesson = got[0].data; PG = { rows: got[1].data || [], e: null };
    root.innerHTML = crumbs("lesson") + '<div class="hdr"><div class="rowx"><h2 style="margin:0">' + esc(S.lesson.title) + "</h2>" + (S.lesson.is_published ? "" : '<span class="tag r">Hidden</span>') + '</div><div class="muted">' + esc(S.lesson.summary || "") + '</div><div class="actions"><button class="btn sec" data-act="edit-lesson">Edit details</button><button class="btn sec" data-act="toggle-lesson">' + (S.lesson.is_published ? "Hide from students" : "Show to students") + '</button><button class="btn sec" data-act="del-lesson">Delete</button></div></div><div id="ctform"></div><div id="ctmsg"></div><h3 class="sec" style="margin:8px 0">Pages</h3><p class="muted">Students go through these one page at a time. With no pages, the notes are split into cards automatically.</p><div id="pglist"></div><div class="actions">' + ["text", "image", "video", "audio", "quiz"].map(function (k) { return '<button class="btn" data-pk="' + k + '">+ ' + (k === "quiz" ? "question" : k) + "</button>"; }).join("") + '</div><div id="pgform"></div>';
    drawPages();
  }
  function drawPages() {
    $("pglist").innerHTML = PG.rows.map(function (p, i) {
      return '<div class="item row"><span style="flex:1;min-width:160px"><b>' + (i + 1) + ". " + esc(p.kind === "quiz" ? "question" : p.kind) + "</b> " + esc(p.title || "") + '<div class="muted">' + esc(((p.body || p.media_url || "") + "").slice(0, 90)) + "</div></span>" +
        '<button class="btn sec" data-pu="' + i + '" aria-label="Move up">↑</button><button class="btn sec" data-pd="' + i + '" aria-label="Move down">↓</button><button class="btn sec" data-pe="' + p.id + '">Edit</button>' + (p.kind === "text" ? '<button class="btn sec" data-pm="' + p.id + '">Explain more</button><button class="btn sec" data-ps="' + p.id + '">Add sketch</button>' : "") + '<button class="btn sec" data-px="' + p.id + '">Delete</button></div>';
    }).join("") || '<div class="empty">No pages yet.</div>';
  }
  /* AI: draw a labelled sketch for a text page; it is added as a picture page right after it */
  function sketchPage(pid) {
    var i, p = null; for (i = 0; i < PG.rows.length; i++) if (PG.rows[i].id === pid) { p = PG.rows[i]; break; }
    if (!p || typeof modal !== "function" || !window.QAI_sketch) return alert("The Studio is not loaded. Refresh the page and try again.");
    var note = function (t, k) { if (typeof toast === "function") toast(t, k); else alert(t); };
    window.QAI_sketch(db, { subject: (S.subject && S.subject.name) || "", topic: (S.topic && S.topic.name) || "", subtopic: S.lesson.title, card: { title: p.title || "", body: p.body || "" }, idea: "", folder: "l" + S.lesson.id,
      done: async function (url, cap) {
        try {
          var later = PG.rows.filter(function (x) { return x.position > p.position || (x.position === p.position && x.id > p.id); }), k;
          for (k = 0; k < later.length; k++) { var u = await db.from("lesson_pages").update({ position: later[k].position + 10 }).eq("id", later[k].id); if (u.error) throw new Error(u.error.message); }
          var ins = await db.from("lesson_pages").insert({ lesson_id: S.lesson.id, kind: "image", title: null, body: cap || null, media_url: url, position: p.position + 10 });
          if (ins.error) throw new Error(ins.error.message); note("Sketch added after this page.", "ok"); showLesson(S.lesson.id);
        } catch (e) { note(e.message, "err"); }
      } });
  }
  /* AI: add one or two clearer cards right after a card that does not explain its idea well enough */
  function explainPage(pid) {
    var i, p = null; for (i = 0; i < PG.rows.length; i++) if (PG.rows[i].id === pid) { p = PG.rows[i]; break; }
    if (!p || typeof modal !== "function" || !window.QAI_call) return alert("The Studio is not loaded. Refresh the page and try again.");
    var note = function (t, k) { if (typeof toast === "function") toast(t, k); else alert(t); };
    var m = modal({ title: "Explain this more", body: '<p class="muted" style="margin:0">The AI adds one or two new cards right after this one that explain the same idea more slowly, with an example. You can edit or delete them afterwards.</p><div class="field"><label>What is unclear? (optional)</label><textarea id="ex_u" placeholder="e.g. students do not see why the sign changes"></textarea></div>', foot: '<button class="btn ghost" data-x>Cancel</button><button class="btn hi" id="ex_go">Explain more</button>' });
    m.querySelector("[data-x]").onclick = m.close;
    document.getElementById("ex_go").onclick = async function () {
      var unclear = document.getElementById("ex_u").value; m.close(); note("Writing a clearer explanation...");
      try {
        var t = S.topic || {}, sub = (S.subject && S.subject.name) || "";
        var r = await window.QAI_call(db, { mode: "expand_card", subject: sub, topic: t.name || "", subtopic: S.lesson.title, card: { title: p.title || "", body: p.body || "" }, unclear: unclear });
        var pages = (r && r.pages || []).filter(function (x) { return x && x.body; }); if (!pages.length) throw new Error("No explanation came back. Try again.");
        var later = PG.rows.filter(function (x) { return x.position > p.position || (x.position === p.position && x.id > p.id); });
        for (i = 0; i < later.length; i++) { var u = await db.from("lesson_pages").update({ position: later[i].position + 10 * pages.length }).eq("id", later[i].id); if (u.error) throw new Error(u.error.message); }
        var rows = pages.map(function (x, k) { return { lesson_id: S.lesson.id, kind: "text", title: x.title || null, body: x.body, position: p.position + 10 * (k + 1) }; });
        var ins = await db.from("lesson_pages").insert(rows); if (ins.error) throw new Error(ins.error.message);
        note(pages.length + " new card(s) added after this one.", "ok"); showLesson(S.lesson.id);
      } catch (e) { note(e.message, "err"); }
    };
  }
  function pageForm(k, p) {
    PG.e = { k: k, id: p && p.id };
    var h = '<div class="card" style="border:2px dashed var(--ink);margin-top:12px"><h3>' + (p ? "Edit" : "New") + " " + (k === "quiz" ? "question" : k) + " page</h3>";
    if (k !== "quiz") h += '<div class="field"><label>Heading (optional)</label><input id="pg_t" value="' + esc(p && p.title) + '"></div>';
    h += '<div class="field"><label>' + (k === "quiz" ? "Question" : k === "text" ? "Text (**two stars** = bold. Table: lines like | A | B | with |---|---| under the header. List: - item. Tip box: > text)" : "Caption (optional)") + '</label><textarea id="pg_b">' + esc(p && p.body) + "</textarea></div>";
    if (k === "image" || k === "video" || k === "audio") h += '<div class="field"><label>' + (k === "video" ? "Video link (YouTube or https), or upload a file" : "Upload a file") + "</label>" + (k === "video" ? '<input id="pg_u" placeholder="https://" value="' + esc(p && p.media_url) + '">' : "") + '<input type="file" id="pg_f" accept="' + k + '/*" style="margin-top:6px"></div>';
    if (k === "quiz") h += '<div class="field"><label>Options, one per line (2 to 5)</label><textarea id="pg_o">' + esc(((p && p.options) || []).join("\n")) + '</textarea></div><div class="field"><label>Right option number</label><input id="pg_c" type="number" min="1" value="' + (p ? (p.correct_index == null ? 0 : p.correct_index) + 1 : 1) + '"></div><div class="field"><label>Explanation (shown after answering)</label><textarea id="pg_x">' + esc(p && p.explanation) + "</textarea></div>";
    h += '<div class="actions"><button class="btn hi" data-act="save-page">Save page</button><button class="btn sec" data-act="cancel-page">Cancel</button></div><div id="pgm"></div></div>';
    $("pgform").innerHTML = h; $("pgform").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  async function savePage() {
    var k = PG.e.k, id = PG.e.id, old = PG.rows.filter(function (r) { return r.id === id; })[0], r = { lesson_id: S.lesson.id, kind: k }, pm = function (t) { $("pgm").innerHTML = '<div class="note err">' + esc(t) + "</div>"; };
    try {
      if (k !== "quiz") r.title = $("pg_t").value.trim() || null;
      r.body = $("pg_b").value.trim() || null; if (k === "text" && !r.body) throw new Error("Write the text first.");
      if (k === "image" || k === "video" || k === "audio") {
        var u = old && old.media_url || null; if (k === "video" && $("pg_u").value.trim()) u = $("pg_u").value.trim();
        var f = $("pg_f").files[0];
        if (f) { if (f.size > 2e7) throw new Error("That file is over 20 MB."); var path = "l" + S.lesson.id + "/" + Date.now() + "-" + f.name.replace(/[^\w.-]/g, "_"), up = await db.storage.from("lesson-media").upload(path, f); if (up.error) throw up.error; u = db.storage.from("lesson-media").getPublicUrl(path).data.publicUrl; }
        if (!u) throw new Error("Add a file" + (k === "video" ? " or a link" : "") + " first."); if (!/^https:\/\//i.test(u)) throw new Error("Links must start with https://"); r.media_url = u;
      }
      if (k === "quiz") {
        var o = $("pg_o").value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean), c = +$("pg_c").value;
        if (!r.body) throw new Error("Write the question first."); if (o.length < 2 || o.length > 5) throw new Error("Add 2 to 5 options."); if (!(c >= 1 && c <= o.length)) throw new Error("The right option number must match one of your options.");
        r.options = o; r.correct_index = c - 1; r.explanation = $("pg_x").value.trim() || null;
      }
      var res;
      if (id) res = await db.from("lesson_pages").update(r).eq("id", id); else { r.position = (PG.rows.length ? Math.max.apply(null, PG.rows.map(function (x) { return x.position; })) : 0) + 10; res = await db.from("lesson_pages").insert(r); }
      if (res.error) throw res.error;
      var again = await db.from("lesson_pages").select("*").eq("lesson_id", S.lesson.id).order("position").order("id"); PG.rows = again.data || []; $("pgform").innerHTML = ""; drawPages();
    } catch (e) { pm(e.message); }
  }

  /* ---------- clicks ---------- */
  root.onclick = async function (e) {
    var b = e.target.closest("button"); if (!b) return; var d = b.dataset, r;
    if (d.nav) { if (d.nav === "subjects") return showSubjects(); if (d.nav === "subject") return showSubject(S.subject.id); if (d.nav === "topic") return showTopic(S.topic.id); }
    if (d.os) return showSubject(+d.os);
    if (d.ot) return showTopic(d.ot === "none" ? null : +d.ot);
    if (d.ol) return showLesson(+d.ol);
    if (d.mv) {
      var list = d.mv === "topic" ? S.topics : S.lessons, i = +d.i, j = i + +d.d; if (j < 0 || j >= list.length) return;
      await reorder(TABLE[d.mv], list.map(function (x) { return x.id; }), i, j); return refresh();
    }
    if (d.qe) return openQ(+d.qe);
    if (d.qt) { var it = QS.items.filter(function (x) { return x.id === +d.qt; })[0]; r = await db.from("questions").update({ is_published: !it.is_published }).eq("id", it.id); if (r.error) return msg(r.error.message, "err"); return loadQuestions(true); }
    if (d.qd) { if (!confirm("Delete this question? This cannot be undone.")) return; r = await db.from("questions").delete().eq("id", +d.qd); if (r.error) return msg(r.error.code === "23503" ? "This question is in students' past tests, so it cannot be deleted. Hide it instead." : r.error.message, "err"); return loadQuestions(true); }
    if (d.pk) return pageForm(d.pk, null);
    if (d.pe) { var pp = PG.rows.filter(function (x) { return x.id === +d.pe; })[0]; return pageForm(pp.kind, pp); }
    if (d.pm) return explainPage(+d.pm);
    if (d.ps) return sketchPage(+d.ps);
    if (d.wl) { window.StudioPreset = { mode: "lesson", subject_id: S.subject && S.subject.id, topic_id: S.topic && S.topic.id, lesson_id: +d.wl }; if (window.dashGo) window.dashGo("studio"); return; }
    if (d.px) { if (!confirm("Delete this page?")) return; r = await db.from("lesson_pages").delete().eq("id", +d.px); if (r.error) return msg(r.error.message, "err"); PG.rows = PG.rows.filter(function (x) { return x.id !== +d.px; }); return drawPages(); }
    if (d.pu !== undefined || d.pd !== undefined) {
      var i2 = +(d.pu !== undefined ? d.pu : d.pd), j2 = d.pu !== undefined ? i2 - 1 : i2 + 1, a = PG.rows[i2], c = PG.rows[j2]; if (!a || !c) return;
      await db.from("lesson_pages").update({ position: c.position }).eq("id", a.id); await db.from("lesson_pages").update({ position: a.position }).eq("id", c.id);
      var ag = await db.from("lesson_pages").select("*").eq("lesson_id", S.lesson.id).order("position").order("id"); PG.rows = ag.data || []; return drawPages();
    }
    var act = d.act; if (!act) return;
    if (act === "new-subject") return showForm("subject", null, { sort_order: Object.keys(SUB).length + 1, visible_to_all: false });
    if (act === "edit-subject") return showForm("subject", S.subject);
    if (act === "new-topic") return showForm("topic", null, { sort_order: S.topics.length + 1 });
    if (act === "edit-topic") return showForm("topic", S.topic);
    if (act === "new-lesson") return showForm("lesson", null, { sort_order: (S.lessons || []).length + 1, lesson_type: "written" });
    if (act === "edit-lesson") return showForm("lesson", S.lesson);
    if (act === "new-sub") return showForm("lesson", null, { sort_order: ((S.subs && S.subs[d.p]) || []).length + 1, lesson_type: "written", parent_id: +d.p });
    if (act === "save-form") return saveForm();
    if (act === "cancel-form") { $("ctform").innerHTML = ""; return; }
    if (act === "cancel-page") { $("pgform").innerHTML = ""; return; }
    if (act === "save-page") return savePage();
    if (act === "new-q") return openQ(null);
    if (act === "save-q") return saveQ();
    if (act === "more-q") { QS.page++; return loadQuestions(false); }
    if (act === "studio-q") return studio("questions");
    if (act === "studio-l") return studio("lesson");
    if (act === "toggle-subject") { r = await db.from("subjects").update({ is_published: !S.subject.is_published }).eq("id", S.subject.id); if (r.error) return msg(r.error.message, "err"); S.subject.is_published = !S.subject.is_published; return refresh(); }
    if (act === "toggle-topic") { r = await db.from("topics").update({ is_published: !S.topic.is_published }).eq("id", S.topic.id); if (r.error) return msg(r.error.message, "err"); S.topic.is_published = !S.topic.is_published; S.topics.forEach(function (t) { if (t.id === S.topic.id) t.is_published = S.topic.is_published; }); return refresh(); }
    if (act === "toggle-lesson") { r = await db.from("lessons").update({ is_published: !S.lesson.is_published }).eq("id", S.lesson.id); if (r.error) return msg(r.error.message, "err"); S.lesson.is_published = !S.lesson.is_published; return refresh(); }
    if (act === "del-subject") { if (!confirm("Delete the subject " + S.subject.name + "? This cannot be undone.")) return; r = await db.from("subjects").delete().eq("id", S.subject.id); if (r.error) return msg(friendly(r.error), "err"); return showSubjects(); }
    if (act === "del-topic") { if (!confirm("Delete the topic " + S.topic.name + "? This cannot be undone.")) return; r = await db.from("topics").delete().eq("id", S.topic.id); if (r.error) return msg(friendly(r.error), "err"); return showSubject(S.subject.id); }
    if (act === "del-lesson") { if (!confirm("Delete this subtopic and all its pages? This cannot be undone.")) return; r = await db.from("lessons").delete().eq("id", S.lesson.id); if (r.error) return msg(friendly(r.error), "err"); return showTopic(S.topic.id); }
    if (act === "publish-subject") { r = await db.rpc("publish_hidden_questions", { p_subject_id: S.subject.id }); if (r.error) return msg(r.error.message, "err"); await showSubject(S.subject.id); return msg(r.data + " question(s) are now visible to students.", "ok"); }
    if (act === "publish-topic") {
      var q = db.from("questions").update({ is_published: true }).eq("subject_id", S.subject.id).eq("is_published", false);
      q = S.topic.id === null ? q.is("topic_id", null) : q.eq("topic_id", S.topic.id); r = await q; if (r.error) return msg(r.error.message, "err");
      await loadQuestions(true); return msg("Hidden questions here are now visible to students.", "ok");
    }
  };
  root.oninput = function (e) { if (e.target.id === "qsearch") { clearTimeout(st); st = setTimeout(function () { QS.q = e.target.value.trim(); loadQuestions(true); }, 300); } };
  root.onchange = function (e) { if (e.target.id === "qfilter") { QS.filter = e.target.value; loadQuestions(true); } };

  showSubjects();
  return { unmount: function () { clearTimeout(st); } };
}};
