/* mod-studio.js: Content Studio. AI writes ORIGINAL questions and lessons; you review before anything is saved. */
window.Mods = window.Mods || {};
window.QAI_call = async function (db, body) {
  var SUPA = "https://hsjaopfkyltvjpsxhdii.supabase.co", PUBKEY = "sb_publishable_UXN0budPmcKVEIcUKepfqA___bLRhpK";
  var s = await db.auth.getSession(), tok = s && s.data && s.data.session && s.data.session.access_token;
  if (!tok) throw new Error("Please sign in again.");
  var res; try { res = await fetch(SUPA + "/functions/v1/ai-content", { method: "POST", headers: { "Content-Type": "application/json", apikey: PUBKEY, Authorization: "Bearer " + tok }, body: JSON.stringify(body) }); }
  catch (e) { throw new Error("Could not reach the AI function. Check your internet, and that an Edge Function named ai-content is deployed in Supabase."); }
  var txt = await res.text(), j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) {}
  if (res.status === 404) throw new Error("The AI function is not deployed yet. In Supabase open Edge Functions and create one named ai-content.");
  if (!res.ok) { var em = (j && (j.error || j.message)) || "The AI request failed (" + res.status + ")."; if (/unknown mode/i.test(em)) em = "Your ai-content function in Supabase is out of date. Paste the newest ai-content-function.ts there and press Deploy."; throw new Error(em); }
  if (j && typeof j === "object" && j.message && !j.lesson && !j.questions && !j.pages && !j.plan) throw new Error("The ai-content function in Supabase is still the sample code (it replied: \"" + String(j.message).slice(0, 60) + "\"). Open Supabase > Edge Functions > ai-content > Code, delete everything, paste the full contents of ai-content-function.ts, and press Deploy.");
  return j;
};
/* ---------- shared helpers (used by the Studio and by the Content editor) ---------- */
window.QAI_rich = function (s) {
  var esc = function (x) { return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var e = function (x) { return window.QMath ? window.QMath.inline(x) : esc(x).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }, sep = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  return String(s || "").replace(/\r/g, "").split(/\n{2,}/).map(function (b) {
    var L = b.split("\n").filter(function (l) { return l.trim() !== ""; }); if (!L.length) return "";
    if (L.length > 1 && L.every(function (l) { return /^\s*\|.*\|\s*$/.test(l); })) {
      var R = L.filter(function (l) { return !sep.test(l); }).map(function (l) { return l.trim().replace(/^\||\|$/g, "").split("|").map(function (c) { return c.trim(); }); });
      if (R.length > 1) return '<div class="tw"><table class="rt"><thead><tr>' + R[0].map(function (c) { return "<th>" + e(c) + "</th>"; }).join("") + "</tr></thead><tbody>" + R.slice(1).map(function (r) { return "<tr>" + r.map(function (c) { return "<td>" + e(c) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
    }
    if (L.every(function (l) { return /^\s*([-*•]|\d+[.)])\s+/.test(l); })) { var ol = /^\s*\d/.test(L[0]); return (ol ? "<ol>" : "<ul>") + L.map(function (l) { return "<li>" + e(l.replace(/^\s*([-*•]|\d+[.)])\s+/, "")) + "</li>"; }).join("") + (ol ? "</ol>" : "</ul>"); }
    if (L.every(function (l) { return /^\s*>/.test(l); })) return '<div class="callout">' + L.map(function (l) { return e(l.replace(/^\s*>\s?/, "")); }).join("<br>") + "</div>";
    return "<p>" + L.map(e).join("<br>") + "</p>";
  }).join("");
};
window.QAI_svgToPng = function (svg) {
  return new Promise(function (res, rej) {
    var img = new Image();
    img.onload = function () { var c = document.createElement("canvas"); c.width = 1200; c.height = 750; var x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 1200, 750); x.drawImage(img, 0, 0, 1200, 750); c.toBlob(function (b) { b ? res(b) : rej(new Error("Could not make the picture.")); }, "image/png"); };
    img.onerror = function () { rej(new Error("The drawing could not be turned into a picture.")); };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
};
/* the AI draws a labelled sketch; the teacher checks it; it is uploaded as a normal picture */
window.QAI_sketch = function (db, o) {
  var E = function (x) { return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var m = modal({ title: "Add a sketch", body: '<p class="muted" style="margin:0">The AI draws a simple labelled diagram. Look at it carefully: use it only if it is correct, or draw it again.</p><div class="field"><label>What should the sketch show?</label><textarea id="sk_i" placeholder="e.g. a labelled animal cell with nucleus, membrane and cytoplasm">' + E(o.idea || "") + '</textarea></div><div id="sk_p" style="text-align:center;margin-top:8px"></div><div id="sk_m"></div>', foot: '<button class="btn ghost" data-x>Cancel</button><button class="btn sec" id="sk_go">Draw it</button><button class="btn hi hid" id="sk_use">Use this sketch</button>' });
  var svg = null, caption = "", say = function (t, k) { var e = document.getElementById("sk_m"); if (e) e.innerHTML = t ? '<div class="note ' + (k || "") + '">' + E(t) + "</div>" : ""; };
  m.querySelector("[data-x]").onclick = m.close;
  document.getElementById("sk_go").onclick = async function () {
    var idea = document.getElementById("sk_i").value; document.getElementById("sk_go").disabled = true; say("Drawing...");
    try {
      var r = await window.QAI_call(db, { mode: "lesson_sketch", subject: o.subject, topic: o.topic, subtopic: o.subtopic, card: o.card, idea: idea, again: !!svg });
      if (!r || !r.svg) throw new Error("No drawing came back. Try again.");
      svg = r.svg; caption = r.caption || "";
      document.getElementById("sk_p").innerHTML = '<img alt="Sketch preview" style="width:100%;border:1px solid #e6e0f5;border-radius:12px;background:#fff" src="data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '"><div class="muted" style="margin-top:4px">' + E(caption) + "</div>";
      document.getElementById("sk_use").classList.remove("hid"); document.getElementById("sk_go").textContent = "Draw it again"; say("");
    } catch (e) { say(e.message, "err"); }
    document.getElementById("sk_go").disabled = false;
  };
  document.getElementById("sk_use").onclick = async function () {
    document.getElementById("sk_use").disabled = true; say("Saving the picture...");
    try {
      var blob, ext = "png", type = "image/png";
      try { blob = await window.QAI_svgToPng(svg); } catch (e) { blob = new Blob([svg], { type: "image/svg+xml" }); ext = "svg"; type = "image/svg+xml"; }
      var path = (o.folder || "sketches") + "/" + Date.now() + "-sketch." + ext, file = new File([blob], "sketch." + ext, { type: type });
      var up = await db.storage.from("lesson-media").upload(path, file); if (up.error) throw new Error("Could not upload the picture: " + (up.error.message || up.error));
      var url = db.storage.from("lesson-media").getPublicUrl(path).data.publicUrl;
      m.close(); o.done(url, caption);
    } catch (e) { say(e.message, "err"); document.getElementById("sk_use").disabled = false; }
  };
};

Mods.studio = {
html: '<div id="stu"></div>',
css: ".mod-studio .tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}.mod-studio .tabs button{border:0;border-radius:20px;padding:9px 16px;background:#ebe5fa;color:var(--ink);font-weight:700;cursor:pointer}.mod-studio .tabs .on{background:var(--ink);color:#fff}" +
 ".mod-studio .grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:640px){.mod-studio .grid2{grid-template-columns:1fr}}" +
 ".mod-studio .dq{border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;background:#fff}.mod-studio .dq.flag{border-color:#e5484d;background:#fff6f6}" +
 ".mod-studio .dq textarea{min-height:60px}.mod-studio .opt{display:flex;gap:8px;align-items:center;margin:6px 0}.mod-studio .opt input[type=text]{flex:1}.mod-studio .opt input[type=radio]{width:18px;height:18px;flex:none}" +
 ".mod-studio .bar{position:sticky;bottom:0;background:#fff;border:1px solid var(--line);border-radius:14px;padding:10px;margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;z-index:3}" +
 ".mod-studio .gh{font-weight:800;margin:16px 0 8px;color:var(--mut)}.mod-studio .actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}.mod-studio .empty{text-align:center;color:var(--mut);padding:18px}",
mount: function (db, user) {
  if (typeof document.addEventListener === "function" && !window.__studioVis) { window.__studioVis = true; document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && window.__studioRefresh) window.__studioRefresh(); }); }
  if (!document.getElementById("css-studio2")) { var __t = document.createElement("style"); __t.id = "css-studio2"; __t.textContent = ".mod-studio .prog{margin:10px 0}.mod-studio .progbar{height:9px;background:#ebe5fa;border-radius:9px;overflow:hidden;margin-bottom:6px}.mod-studio .progbar i{display:block;height:100%;background:linear-gradient(90deg,#4b1fb0,#f6b400);transition:width .4s}.mod-studio .outline{display:grid;gap:4px;margin:8px 0 12px}.mod-studio .ol{display:flex;gap:8px;align-items:center;color:var(--mut);font-size:14px}.mod-studio .ol span{width:22px;height:22px;border-radius:50%;background:#ebe5fa;display:grid;place-items:center;font-size:12px;font-weight:800;flex:none}.mod-studio .ol.done{color:#16213f}.mod-studio .ol.done span{background:#0f9d6b;color:#fff}.mod-studio .dq.saved{background:#faf8fe}.mod-studio .savedtxt{margin-top:6px;font-size:14px;line-height:1.6;color:#2a2650}.mod-studio textarea.tall{min-height:200px}.mod-studio .tree{max-height:300px;overflow:auto;border:1.5px solid var(--line);border-radius:14px;padding:6px;background:#fff}.mod-studio .trow{display:flex;gap:8px;align-items:center;width:100%;text-align:left;background:none;padding:9px 10px;border-radius:10px;border:0;margin-bottom:2px}.mod-studio .trow:hover{background:var(--tint)}.mod-studio .trow.on{background:var(--tint2);box-shadow:inset 3px 0 0 var(--hi)}.mod-studio .trow.sub{margin-left:20px;width:calc(100% - 20px);font-size:14px}.mod-studio .trow .tt{flex:1;font-weight:700;color:#16213f}.mod-studio .vh{background:#fff8d6;border-left:4px solid var(--hi);border-radius:10px;padding:8px 12px;margin-top:8px;font-size:14px}.mod-studio .rpv{border:1px dashed var(--line);border-radius:12px;padding:10px 12px;margin-top:6px;background:#fcfbff;font-size:14px}.mod-studio .rich p{margin:0 0 10px;line-height:1.7}.mod-studio .rich ul,.mod-studio .rich ol{margin:0 0 10px;padding-left:22px}.mod-studio .rich .tw{overflow-x:auto;margin-bottom:10px}.mod-studio .rich table{border-collapse:collapse;width:100%;font-size:13.5px;background:#fff}.mod-studio .rich th,.mod-studio .rich td{border:1px solid var(--line);padding:6px 8px;text-align:left}.mod-studio .rich th{background:var(--tint2)}.mod-studio .rich .callout{background:#fff8d6;border-left:4px solid var(--hi);border-radius:8px;padding:8px 12px;margin-bottom:10px}"; document.head.appendChild(__t); }
  if (!document.getElementById("css-studio")) { var __s = document.createElement("style"); __s.id = "css-studio"; __s.textContent = Mods.studio.css; document.head.appendChild(__s); }
  var $ = function (i) { return document.getElementById(i); };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  async function pageAll(make) {
    var out = [], from = 0, step = 1000, r;
    for (;;) { r = await make().range(from, from + step - 1); if (r.error) return { data: out, error: r.error }; out = out.concat(r.data || []); if (!r.data || r.data.length < step) break; from += step; }
    return { data: out };
  }
  var LES = [], LP = {}, PC = {}, dupTotal = 0, root = $("stu"), tab = "q", subjects = [], topics = [], drafts = [], lesson = null, seq = 0, stopFlag = false, busy = false, preset = window.StudioPreset || null; window.StudioPreset = null;
  if (preset && preset.mode === "lesson") tab = "l";
  function msg(t, k) { var e = $("stmsg"); if (e) e.innerHTML = t ? '<div class="note ' + (k || "") + '">' + esc(t) + "</div>" : ""; }
  async function ai(body) { return window.QAI_call(db, body); }
  function pickLesson(r) {
    var l = r && (r.lesson || (r.data && r.data.lesson) || (Array.isArray(r.pages) ? r : null));
    if (!l || !Array.isArray(l.pages)) throw new Error("The AI function answered in an unexpected format (it sent: " + (r && typeof r === "object" ? Object.keys(r).join(", ") || "nothing" : String(r)) + "). Re-deploy the latest ai-content function from the project files, then try again.");
    var pages = l.pages.map(function (p) {
      if (!p || typeof p !== "object") return null;
      if (p.kind === "quiz") { var o = Array.isArray(p.options) ? p.options.map(String).filter(Boolean) : []; var ci = parseInt(p.correct_index); if (o.length < 2 || !(ci >= 0 && ci < o.length)) return null; return { kind: "quiz", body: String(p.body || ""), options: o, correct_index: ci, explanation: p.explanation || "" }; }
      if (!p.body) return null; return { kind: "text", title: p.title || "", body: String(p.body) };
    }).filter(Boolean);
    if (pages.length < 2) throw new Error("The AI lesson came back empty. Try again.");
    return { title: String(l.title || ""), summary: String(l.summary || ""), pages: pages };
  }
  var subOpts = function (sel) { return subjects.map(function (s) { return '<option value="' + s.id + '" ' + (s.id === sel ? "selected" : "") + ">" + esc(s.name) + "</option>"; }).join(""); };
  var topOpts = function (sid, sel, any) { return (any ? '<option value="">' + any + "</option>" : "") + topics.filter(function (t) { return t.subject_id === sid; }).map(function (t) { return '<option value="' + t.id + '" ' + (t.id === sel ? "selected" : "") + ">" + esc(t.name) + "</option>"; }).join(""); };
  var pickOpts = function (tid) { var l = LES.filter(function (x) { return x.topic_id === tid; }), by = {}; l.forEach(function (x) { if (x.parent_id) (by[x.parent_id] = by[x.parent_id] || []).push(x); });
    return '<option value="">Type my own below</option>' + l.filter(function (x) { return !x.parent_id; }).map(function (x) { return '<option value="' + x.id + '">' + esc(x.title) + (x.is_published ? "" : " (draft)") + "</option>" + (by[x.id] || []).map(function (c) { return '<option value="' + c.id + '">&nbsp;&nbsp;&nbsp;- ' + esc(c.title) + (c.is_published ? "" : " (draft)") + "</option>"; }).join(""); }).join(""); };
  var subName = function (id) { var s = subjects.filter(function (x) { return x.id === id; })[0]; return s ? s.name : ""; };

  function draw() {
    var sid = preset && preset.subject_id || (subjects[0] && subjects[0].id), tid = preset && preset.topic_id || null;
    var head = '<h2>Content Studio</h2><p class="muted">AI writes original JAMB-style questions and lessons for you. It never copies real past papers. You check everything before it is saved.</p><div class="tabs">' +
      [["q", "Make questions"], ["x", "Import from text"], ["l", "Draft a lesson"], ["r", "Student reports"]].map(function (t) { return '<button data-tab="' + t[0] + '" class="' + (tab === t[0] ? "on" : "") + '">' + t[1] + "</button>"; }).join("") + '</div><div class="actions" style="margin:0 0 8px"><button class="btn sec" id="st_ping">Test AI connection</button></div><div id="stmsg"></div>';
    var body = "";
    if (tab === "q") body = '<div class="card"><div class="grid2"><div class="field"><label>Subject</label><select id="st_sub">' + subOpts(sid) + '</select></div><div class="field"><label>Topic</label><select id="st_top">' + topOpts(sid, tid, "Every topic in this subject") + '</select></div><div class="field"><label>Questions per topic</label><select id="st_n"><option>5</option><option selected>10</option><option>15</option></select></div><div class="field"><label>Difficulty</label><select id="st_d"><option value="mixed">Mixed</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select></div></div><label class="chk"><input type="checkbox" id="st_v" checked>Double-check the answers (recommended: questions the AI is unsure about are flagged)</label><div class="actions"><button class="btn hi" id="st_go">Make questions</button><button class="btn sec hid" id="st_stop">Stop</button></div><div id="st_prog" class="muted" style="margin-top:8px"></div></div><div id="st_res"></div>';
    else if (tab === "x") body = '<div class="card"><p class="muted">Paste questions you wrote yourself or have permission to use, or choose a PDF. The AI tidies them into the right format. It does not make up answers: if the answer is missing you pick it.</p><div class="grid2"><div class="field"><label>Subject</label><select id="st_sub">' + subOpts(sid) + '</select></div><div class="field"><label>Topic (optional)</label><select id="st_top">' + topOpts(sid, tid, "No topic yet") + '</select></div><div class="field"><label>Year (only for real past questions)</label><input id="st_y" type="number" placeholder="e.g. 2019"></div><div class="field"><label>Or choose a PDF (under 4 MB)</label><input id="st_f" type="file" accept="application/pdf"></div></div><div class="field"><label>Paste the questions here</label><textarea id="st_t" style="min-height:140px"></textarea></div><label class="chk"><input type="checkbox" id="st_own">These questions are mine, or I have permission to use them</label><div class="actions"><button class="btn hi" id="st_ex">Tidy these questions</button></div></div><div id="st_res"></div>';
    else if (tab === "l") body = '<div class="card"><div class="grid2"><div class="field"><label>Subject</label><select id="st_sub">' + subOpts(sid) + '</select></div><div class="field"><label>Topic</label><select id="st_top">' + topOpts(sid, tid) + '</select></div></div><div id="st_miss"></div><div class="field"><label>Subtopic</label><select id="st_l1"></select></div><div class="field hid" id="st_l2w"><label>Sub-subtopic</label><select id="st_l2"></select></div><input type="hidden" id="st_pick" value=""><div id="st_items"></div><div class="actions" style="margin:0 0 6px"><button class="btn sec sm" id="st_next">Next unfinished</button></div><div class="field"><label>Subtopic (the lesson to write)</label><input id="st_s" placeholder="e.g. Parts of a cell"></div><div id="st_cont"></div><div class="actions"><button class="btn hi" id="st_dl">Start the lesson</button></div><p class="muted" style="margin:6px 0 0">The AI first makes an outline, then writes the lesson a few sections at a time so you can read as it goes. Save what is ready and continue later.</p></div><div id="st_res"></div>';
    else body = '<div id="st_res"><p class="muted">Loading...</p></div>';
    root.innerHTML = head + body;
    if (tab === "r") loadReports(); else if (tab === "l") { drawTree(); showCont(); drawLesson(); refreshMiss(); } else drawDrafts();
  }
  function qcard(d) {
    return '<div class="dq ' + (d.check ? "flag" : "") + '" data-id="' + d._id + '">' + (d.check ? '<div class="tag r" style="margin-bottom:6px">' + (d.correct ? "Check this one: the AI second pass disagreed" : "Choose the correct answer") + "</div>" : "") +
      '<textarea data-f="question">' + esc(d.question) + "</textarea>" + ["a", "b", "c", "d"].map(function (l) { return '<div class="opt"><input type="radio" name="r' + d._id + '" data-f="correct" value="' + l.toUpperCase() + '" ' + (d.correct === l.toUpperCase() ? "checked" : "") + '><b>' + l.toUpperCase() + '</b><input type="text" data-f="' + l + '" value="' + esc(d[l]) + '"></div>'; }).join("") +
      '<textarea data-f="explanation" placeholder="Explanation">' + esc(d.explanation) + '</textarea><div class="actions" style="margin-top:6px"><label class="chk" style="margin:0"><input type="checkbox" data-f="keep" ' + (d.keep ? "checked" : "") + '>Save this one</label><button class="btn sec" data-del="' + d._id + '">Remove</button></div></div>';
  }
  function drawDrafts() {
    var el = $("st_res"); if (!el) return;
    if (!drafts.length) { el.innerHTML = ""; return; }
    var groups = {}, order = []; drafts.forEach(function (d) { var k = d.topic || "No topic"; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(d); });
    var flagged = drafts.filter(function (d) { return d.check; }).length, kept = drafts.filter(function (d) { return d.keep; }).length;
    el.innerHTML = '<div class="card"><b>' + drafts.length + " draft question" + (drafts.length === 1 ? "" : "s") + "</b>" + (flagged ? ' <span class="tag r">' + flagged + " to check</span>" : "") + '<div class="muted">Read each one. Fix anything wrong, untick the ones you do not want, then save.</div></div>' +
      order.map(function (k) { return '<div class="gh">' + esc(k) + " (" + groups[k].length + ")</div>" + groups[k].map(qcard).join(""); }).join("") +
      '<div class="bar"><b id="st_cnt">' + kept + " selected</b><button class=\"btn sec\" data-all=\"1\">All</button><button class=\"btn sec\" data-all=\"0\">None</button><button class=\"btn sec\" data-all=\"ok\">Only unflagged</button><select id=\"st_pub\"><option value=\"0\">Save as hidden</option><option value=\"1\">Save and publish</option></select><button class=\"btn hi\" id=\"st_save\">Save selected</button></div>";
  }
  async function loadAll() {
    var a = await Promise.all([
      pageAll(function () { return db.from("subjects").select("id,name").order("sort_order").order("id"); }),
      pageAll(function () { return db.from("topics").select("id,name,subject_id").order("sort_order").order("id"); }),
      pageAll(function () { return db.from("lessons").select("id,title,topic_id,parent_id,is_published").order("sort_order").order("id"); }),
      pageAll(function () { return db.from("lesson_plans").select("lesson_id,plan,next_section,quiz_done").order("lesson_id"); })]);
    subjects = a[0].data || []; topics = a[1].data || []; LES = a[2].data || []; LP = {}; (a[3].data || []).forEach(function (x) { LP[x.lesson_id] = x; }); PC = {};
    draw(); await loadPC(); drawPickers(); applyPreset(); refreshMiss();
  }

  /* ----- make questions ----- */
  async function generate() {
    var sid = +$("st_sub").value, tv = $("st_top").value, n = +$("st_n").value, diff = $("st_d").value, verify = $("st_v").checked;
    var list = tv ? topics.filter(function (t) { return t.id === +tv; }) : topics.filter(function (t) { return t.subject_id === sid; });
    if (!list.length) return msg("This subject has no topics yet. Add topics in Content first.", "err");
    busy = true; stopFlag = false; drafts = []; dupTotal = 0; msg(""); $("st_go").disabled = true; $("st_stop").classList.remove("hid");
    var fails = [], i, t, av, r;
    for (i = 0; i < list.length; i++) {
      if (stopFlag) break; t = list[i]; $("st_prog").textContent = "Topic " + (i + 1) + " of " + list.length + ": " + t.name + "...";
      av = await db.from("questions").select("question_text").eq("subject_id", sid).order("id", { ascending: false }).limit(300);
      try {
        r = await ai({ mode: "questions", subject: subName(sid), topic: t.name, count: n, difficulty: diff, verify: verify, avoid: drafts.map(function (x) { return x.question; }).concat((av.data || []).map(function (x) { return x.question_text; })) });
        dupTotal += (r && r.duplicates_removed) || 0;
        (r.questions || []).forEach(function (q) { q.subject_id = sid; q.topic = t.name; q.keep = !q.check; q._id = ++seq; drafts.push(q); });
      } catch (e) { fails.push(t.name + ": " + e.message); if (/limit|key|credit|set up|model|signed|staff|deployed|reach/i.test(e.message)) break; }
      drawDrafts();
    }
    busy = false; $("st_go").disabled = false; $("st_stop").classList.add("hid"); $("st_prog").textContent = "";
    msg(drafts.length ? "Done. " + drafts.length + " draft question(s) are ready to review." + (dupTotal ? " " + dupTotal + " repeat(s) of questions you already have were left out." : "") + (fails.length ? " Some topics failed: " + fails.join("; ") : "") : (fails.join("; ") || "No questions were made."), drafts.length && !fails.length ? "ok" : "err");
  }
  async function extract() {
    if (!$("st_own").checked) return msg("Please tick the box to confirm you may use these questions.", "err");
    var sid = +$("st_sub").value, tv = $("st_top").value, text = $("st_t").value, f = $("st_f").files[0], year = $("st_y").value.trim(), body = { mode: "extract", subject: subName(sid), topic: tv ? (topics.filter(function (t) { return t.id === +tv; })[0] || {}).name : "", text: text };
    if (!text.trim() && !f) return msg("Paste some questions or choose a PDF first.", "err");
    $("st_ex").disabled = true; msg("Reading the questions...");
    try {
      if (f) { if (f.size > 4e6) throw new Error("That PDF is over 4 MB. Split it into smaller parts."); body.pdf_base64 = await new Promise(function (res, rej) { var rd = new FileReader(); rd.onload = function () { res(String(rd.result).split(",")[1]); }; rd.onerror = rej; rd.readAsDataURL(f); }); }
      var r = await ai(body); drafts = (r.questions || []).map(function (q) { q.subject_id = sid; q.topic = body.topic || ""; q.year = year; q.keep = !q.check; q._id = ++seq; return q; });
      msg(drafts.length + " question(s) found. " + (drafts.filter(function (d) { return d.check; }).length ? "Some have no answer yet: choose it before saving." : ""), "ok");
    } catch (e) { msg(e.message, "err"); }
    $("st_ex").disabled = false; drawDrafts();
  }
  async function saveDrafts() {
    var pick = drafts.filter(function (d) { return d.keep; });
    if (!pick.length) return msg("Nothing is selected.", "err");
    var bad = pick.filter(function (d) { return !d.correct || !d.question || !d.a || !d.b; });
    if (bad.length) return msg(bad.length + " selected question(s) still need a correct answer or text. Fix or untick them.", "err");
    var pub = $("st_pub").value === "1", ok = 0, skipped = 0, i, chunk, r, bySub = {};
    pick.forEach(function (d) { (bySub[d.subject_id] = bySub[d.subject_id] || []).push({ question: d.question, a: d.a, b: d.b, c: d.c || "", d: d.d || "", correct: d.correct, explanation: d.explanation || "", difficulty: d.difficulty || "medium", year: d.year || "", topic: d.topic || "", published: pub }); });
    $("st_save").disabled = true;
    for (var sid in bySub) for (i = 0; i < bySub[sid].length; i += 50) {
      chunk = bySub[sid].slice(i, i + 50); r = await db.rpc("import_questions", { p_subject_id: +sid, p_rows: chunk });
      if (r.error) { $("st_save").disabled = false; return msg("Saved " + ok + " before an error: " + r.error.message, "err"); }
      ok += (typeof r.data === "number" ? r.data : chunk.length); skipped += chunk.length - (typeof r.data === "number" ? r.data : chunk.length);
    }
    drafts = drafts.filter(function (d) { return !d.keep; }); drawDrafts(); msg(ok + " question(s) saved" + (pub ? " and published." : " as hidden. Publish them from Content when you are happy.") + (skipped ? " " + skipped + " were skipped because you already have them." : ""), "ok");
  }

  /* ----- lesson ----- */
  /* ----- lesson: outline first, then written a few sections at a time; save and continue later ----- */
  var LS_BATCH = 2;
  function unexpected(r) { return "The AI function answered in an unexpected format (it sent: " + (r && typeof r === "object" ? Object.keys(r).join(", ") || "nothing" : String(r)) + "). Re-deploy the latest ai-content function from the project files, then try again."; }
  function cleanCard(p) {
    if (!p || typeof p !== "object") return null;
    if (p.kind === "quiz") { var o = Array.isArray(p.options) ? p.options.map(String).filter(Boolean) : [], ci = parseInt(p.correct_index); if (o.length < 2 || !(ci >= 0 && ci < o.length)) return null; return { kind: "quiz", title: "", body: String(p.body || ""), options: o, correct_index: ci, explanation: p.explanation || "" }; }
    if (!p.body) return null; return { kind: "text", title: p.title || "", body: String(p.body), section: p.section };
  }
  var texts = function () { return lesson.pages.filter(function (p) { return p.kind === "text"; }); };
  var quizzes = function () { return lesson.pages.filter(function (p) { return p.kind === "quiz"; }); };
  function lessonStatus(x) {
    var lp = LP[x.id], n = PC[x.id] || 0, tot = lp && lp.plan && lp.plan.sections ? lp.plan.sections.length : 0;
    if (lp && PC[x.id] === 0) return { t: "Cards deleted: start again", c: "r", done: false, stale: true };
    if (lp && lp.quiz_done && lp.next_section >= tot) return { t: x.is_published ? "Live" : "Complete", c: "g", done: true };
    if (lp) return { t: (lp.next_section || 0) + " of " + tot + " sections", c: "y", done: false };
    if (n) return { t: n + " card" + (n === 1 ? "" : "s") + (x.is_published ? " · live" : ""), c: x.is_published ? "g" : "", done: !!x.is_published };
    return { t: "Not started", c: "r", done: false };
  }
  function treeItems(tid) {
    var l = LES.filter(function (x) { return x.topic_id === tid; }), by = {}, out = [];
    l.forEach(function (x) { if (x.parent_id) (by[x.parent_id] = by[x.parent_id] || []).push(x); });
    l.filter(function (x) { return !x.parent_id; }).forEach(function (x) { out.push({ x: x, sub: false, kids: (by[x.id] || []).length }); (by[x.id] || []).forEach(function (c) { out.push({ x: c, sub: true, kids: 0 }); }); });
    return out;
  }
  function drawPickers() {
    var l1 = $("st_l1"); if (!l1) return; var tid = +($("st_top") || {}).value, cur = +($("st_pick") || {}).value || 0;
    var row = LES.filter(function (x) { return x.id === cur; })[0], curL1 = cur, curL2 = 0; if (row && row.parent_id) { curL1 = row.parent_id; curL2 = cur; }
    var items = treeItems(tid), tops = items.filter(function (it) { return !it.sub; });
    l1.innerHTML = '<option value="">Choose a subtopic...</option>' + tops.map(function (it) { return '<option value="' + it.x.id + '"' + (it.x.id === curL1 ? " selected" : "") + ">" + esc(it.x.title) + " — " + esc(lessonStatus(it.x).t) + (it.kids ? " (" + it.kids + " parts)" : "") + "</option>"; }).join("");
    l1.value = curL1 ? String(curL1) : "";
    var kids = items.filter(function (it) { return it.sub && it.x.parent_id === curL1; }), w = $("st_l2w"), l2 = $("st_l2");
    if (w) w.classList.toggle("hid", !kids.length);
    if (l2) { l2.innerHTML = '<option value="">The whole subtopic (an overview of all its parts)</option>' + kids.map(function (it) { return '<option value="' + it.x.id + '"' + (it.x.id === curL2 ? " selected" : "") + ">" + esc(it.x.title) + " — " + esc(lessonStatus(it.x).t) + "</option>"; }).join(""); l2.value = curL2 ? String(curL2) : ""; }
  }
  var drawTree = drawPickers;
  function onPickChange(which) {
    var v1 = $("st_l1").value, v2 = $("st_l2") ? $("st_l2").value : "", id = which === 1 ? v1 : (v2 || v1);
    $("st_pick").value = id || ""; var pl = LES.filter(function (x) { return x.id === +id; })[0]; if (pl) $("st_s").value = pl.title;
    drawPickers(); showCont();
  }
  function pickLessonId(id) {
    var o = $("st_pick"); if (!o) return; o.value = String(id); var pl = LES.filter(function (x) { return x.id === +id; })[0]; if (pl) $("st_s").value = pl.title; drawPickers(); showCont();
  }
  async function onTopicChange() { $("st_pick").value = ""; await loadPC(); drawPickers(); showCont(); refreshMiss(); }
  // an item such as "Photosynthesis, Chemosynthesis and Mineral requirements" treats several things: each gets its own section
  function itemsOf(t) {
    var parts = String(t || "").replace(/\([^)]*\)/g, function (m) { return m.replace(/,/g, "§"); }).split(/\s*(?:;|,|\band\b|\/)\s*/i).map(function (x) { return x.replace(/§/g, ",").trim(); }).filter(Boolean);
    return parts.length >= 2 ? parts : [];
  }
  function nextUnfinished() {
    var items = treeItems(+$("st_top").value); for (var i = 0; i < items.length; i++) if (!lessonStatus(items[i].x).done) return pickLessonId(items[i].x.id);
    msg("Everything in this topic is written.", "ok");
  }
  window.__studioRefresh = function () { if (tab === "l" && $("st_l1")) reloadStructure(); };
  async function applyPreset() {
    if (!preset || !preset.lesson_id || tab !== "l") return; var id = preset.lesson_id; preset.lesson_id = null;
    var l = LES.filter(function (x) { return x.id === id; })[0]; if (!l) return;
    if ($("st_sub")) { var t = topics.filter(function (x) { return x.id === l.topic_id; })[0]; if (t) { $("st_sub").value = String(t.subject_id); $("st_top").innerHTML = topOpts(t.subject_id, l.topic_id, ""); } }
    if ($("st_top")) $("st_top").value = String(l.topic_id); await loadPC(); pickLessonId(id);
  }
  var MISS = null;
  async function reloadStructure() {
    var t = await pageAll(function () { return db.from("topics").select("id,name,subject_id").order("sort_order").order("id"); }); topics = t.data || topics;
    await loadAllQuiet();
    var sid = +($("st_sub") || {}).value; if ($("st_top") && sid) { var cur = +$("st_top").value; $("st_top").innerHTML = topOpts(sid, cur, ""); }
    drawPickers(); showCont(); await refreshMiss();
  }
  async function refreshMiss() {
    var el = $("st_miss"); if (!el) return; var sid = +($("st_sub") || {}).value; MISS = null; el.innerHTML = "";
    if (!sid) return; var r = await db.rpc("syllabus_missing", { p_subject: sid }); if (r.error || !r.data) return;
    MISS = r.data; var n = (MISS.topics || 0) + (MISS.items || 0); if (!n) return;
    el.innerHTML = '<div class="note err">' + (MISS.topics ? MISS.topics + " topic" + (MISS.topics === 1 ? "" : "s") + " and " : "") + (MISS.items || 0) + " item" + ((MISS.items || 0) === 1 ? "" : "s") + ' from the official syllabus ' + (n === 1 ? "was" : "were") + ' deleted from this subject. <button class="btn sm hi" id="st_restore">Restore them</button></div>';
  }
  async function restoreSyllabus() {
    var sid = +$("st_sub").value; if (!sid) return; msg("Restoring...");
    var r = await db.rpc("restore_syllabus", { p_subject: sid });
    if (r.error) return msg(r.error.message, "err");
    await reloadStructure(); msg("Restored " + ((r.data && r.data.topics) || 0) + " topic(s) and " + ((r.data && r.data.items) || 0) + " item(s) as hidden drafts. You can write them again now.", "ok");
  }
  function restartAsk(lid) {
    var m = modal({ title: "Start this lesson over", body: '<p style="margin:0">The saved outline and progress are cleared so the lesson can be written again from the beginning.</p><p class="muted">Do you also want to delete the cards that are already saved in this lesson?</p>', foot: '<button class="btn ghost" data-x>Cancel</button><button class="btn sec" id="rs_keep">Keep the old cards</button><button class="btn danger" id="rs_del">Delete the old cards too</button>' });
    m.querySelector("[data-x]").onclick = m.close;
    var go = async function (del) { m.close(); await restartLesson(lid, del); };
    $("rs_keep").onclick = function () { go(false); }; $("rs_del").onclick = function () { go(true); };
  }
  async function restartLesson(lid, delCards) {
    var a = await db.from("lesson_plans").delete().eq("lesson_id", lid); if (a.error) return msg(a.error.message, "err");
    if (delCards) { var b = await db.from("lesson_pages").delete().eq("lesson_id", lid); if (b.error) return msg(b.error.message, "err"); }
    lesson = null; await loadAllQuiet(); drawLesson(); drawPickers(); showCont(); msg("Cleared. Press Start the lesson to write it again.", "ok");
  }
  function showCont() {
    var el = $("st_cont"); if (!el) return; var id = +($("st_pick") || {}).value, lp = LP[id], kids = LES.filter(function (x) { return x.parent_id === id; }).length, h = "";
    if (lp && PC[id] === 0) h += '<div class="note err">The cards of this lesson were deleted, so its saved progress is out of date. Press "Start the lesson" to write it again from the beginning.</div>';
    else if (lp) h += '<div class="note ok">This lesson was started: ' + (lp.next_section || 0) + " of " + lp.plan.sections.length + " sections written" + (lp.quiz_done ? ", questions added" : "") + '. Press "Continue the lesson" to carry on where you stopped. <button class="btn sm ghost" id="st_restart">Start over</button></div>';
    if (kids) h += '<div class="note">This subtopic has ' + kids + " sub-subtopics. For shorter runs, choose a sub-subtopic in the next drop-down and write it on its own page. Writing the whole subtopic makes an overview that touches all of them.</div>";
    else { var it = id ? itemsOf((LES.filter(function (x) { return x.id === id; })[0] || {}).title) : []; if (it.length) h += '<div class="note ok">This page treats ' + it.length + " items: " + it.map(esc).join(", ") + ". Each one will get its own section on the page.</div>"; }
    el.innerHTML = h; var b = $("st_dl"); if (b) b.textContent = lp && PC[id] !== 0 ? "Continue the lesson" : "Start the lesson";
  }
  async function loadSavedPages(lid) {
    var pr = await db.from("lesson_pages").select("id,kind,title,body,options,correct_index,explanation,position,media_url").eq("lesson_id", lid).order("position");
    lesson.pages = (pr.data || []).map(function (p) { return { kind: p.kind, title: p.title || "", body: p.body || "", options: p.options || [], correct_index: p.correct_index, explanation: p.explanation || "", media_url: p.media_url || null, db_id: p.id, position: p.position }; });
  }
  async function startLesson() {
    var sid = +$("st_sub").value, tv = $("st_top").value, sub = $("st_s").value.trim();
    if (!tv) return msg("Choose a topic first.", "err"); if (!sub) return msg("Type the subtopic to write.", "err");
    var pk = LES.filter(function (x) { return x.id === +$("st_pick").value; })[0];
    if (pk) {
      var ex = await db.from("lessons").select("id").eq("id", pk.id);
      if (!(ex.data || []).length) { await reloadStructure(); return msg("That lesson was deleted in Content, so I refreshed the list. Choose it again, or press Restore if it is a syllabus item.", "err"); }
      await loadPC(true);
      if (LP[pk.id] && (PC[pk.id] || 0) === 0) { await db.from("lesson_plans").delete().eq("lesson_id", pk.id); delete LP[pk.id]; msg("Its old cards were deleted, so I am starting it again."); }
    }
    if (pk && pk.title.toLowerCase() === sub.toLowerCase() && LP[pk.id]) return resumeLesson(pk.id);
    var t = topics.filter(function (x) { return x.id === +tv; })[0];
    var same = pk && pk.title.toLowerCase() === sub.toLowerCase();
    var covers = same ? LES.filter(function (x) { return x.parent_id === pk.id; }).map(function (x) { return x.title; }) : []; if (!covers.length) covers = itemsOf(sub);
    $("st_dl").disabled = true; msg("Making the outline...");
    try {
      var r = await ai({ mode: "lesson_plan", subject: subName(sid), topic: t.name, subtopic: sub, covers: covers });
      if (!r || !r.plan || !Array.isArray(r.plan.sections)) throw new Error(unexpected(r));
      lesson = { sid: sid, tid: t.id, tname: t.name, sub: sub, lid: same ? pk.id : null, title: r.plan.title, summary: r.plan.summary, plan: r.plan, pages: [], next: 0, quiz: false };
      if (lesson.lid) await loadSavedPages(lesson.lid);
      msg('Outline ready. Press "Write the next sections".', "ok");
    } catch (e) { lesson = null; msg(e.message, "err"); }
    $("st_dl").disabled = false; drawLesson();
  }
  async function resumeLesson(lid) {
    var lp = LP[lid], l = LES.filter(function (x) { return x.id === lid; })[0], t = topics.filter(function (x) { return x.id === l.topic_id; })[0];
    var row = await db.from("lessons").select("title,summary").eq("id", lid).single();
    lesson = { sid: t ? t.subject_id : +$("st_sub").value, tid: l.topic_id, tname: t ? t.name : "", sub: l.title, lid: lid, title: (row.data && row.data.title) || l.title, summary: (row.data && row.data.summary) || "", plan: lp.plan, pages: [], next: lp.next_section || 0, quiz: !!lp.quiz_done };
    await loadSavedPages(lid); msg("Continuing from where you stopped.", "ok"); drawLesson();
  }
  async function writeBatch(count) {
    var from = lesson.next, total = lesson.plan.sections.length, take = Math.min(count, total - from); if (take <= 0) return;
    var done = texts().slice(-3).map(function (p) { return { title: p.title, body: p.body.slice(0, 260) }; });
    var r = await ai({ mode: "lesson_cards", subject: subName(lesson.sid), topic: lesson.tname, subtopic: lesson.sub, plan: lesson.plan.sections, from: from, count: take, done: done });
    var pages = (r && r.pages || []).map(cleanCard).filter(function (p) { return p && p.kind === "text"; });
    if (!pages.length) throw new Error("The AI did not return a usable section. Try again.");
    // a section arrives as a series of short cards; "section" says which outline item each card belongs to
    var seen = {}; pages.forEach(function (p) { p.sec = p.section != null && p.section >= from && p.section < from + take ? p.section : from; delete p.section; seen[p.sec] = 1; });
    var nx = from; while (seen[nx]) nx++; pages.sort(function (x, y) { return x.sec - y.sec; });
    var at = lesson.pages.length, k; for (k = 0; k < lesson.pages.length; k++) if (lesson.pages[k].kind === "quiz") { at = k; break; }
    lesson.pages.splice.apply(lesson.pages, [at, 0].concat(pages)); lesson.next = nx;
  }
  async function runBatches(max) {
    if (busy || !lesson) return; busy = true; stopFlag = false; drawLesson();
    try {
      for (var i = 0; i < max; i++) {
        if (stopFlag || lesson.next >= lesson.plan.sections.length) break;
        msg("Writing sections " + (lesson.next + 1) + " to " + Math.min(lesson.next + LS_BATCH, lesson.plan.sections.length) + " of " + lesson.plan.sections.length + "...");
        await writeBatch(LS_BATCH); drawLesson();
      }
      msg(lesson.next >= lesson.plan.sections.length ? "All sections are written. Now write the questions, then save." : stopFlag ? "Stopped. Save what is ready, or continue." : lesson.next + " of " + lesson.plan.sections.length + " sections written. Read them, then continue.", "ok");
    } catch (e) { msg(e.message + " Everything written so far is kept. Press the button to try again.", "err"); }
    busy = false; drawLesson();
  }
  async function writeQuiz() {
    if (busy || !lesson) return; if (!texts().length) return msg("Write some sections first.", "err");
    busy = true; msg("Writing the questions..."); drawLesson();
    try {
      var av = quizzes().map(function (p) { return p.body; });
      var bank = await db.from("questions").select("question_text").eq("topic_id", lesson.tid).order("id", { ascending: false }).limit(150);
      (bank.data || []).forEach(function (x) { av.push(x.question_text); });
      var body = texts().map(function (p) { return (p.title ? p.title + ". " : "") + p.body; }).join("\n\n");
      var r = await ai({ mode: "lesson_quiz", subject: subName(lesson.sid), topic: lesson.tname, subtopic: lesson.sub, lesson: body, count: 7, avoid: av });
      var pages = (r && r.pages || []).map(cleanCard).filter(function (p) { return p && p.kind === "quiz"; });
      if (!pages.length) throw new Error("No new questions came back. Try again.");
      pages.forEach(function (p) { lesson.pages.push(p); }); lesson.quiz = true;
      msg(pages.length + " new question(s) added" + (r.duplicates_removed ? ". " + r.duplicates_removed + " repeat(s) of questions you already have were left out" : "") + ". Review them, then save.", "ok");
    } catch (e) { msg(e.message, "err"); }
    busy = false; drawLesson();
  }
  function expandAt(i) {
    var p = lesson && lesson.pages[i]; if (!p || p.kind !== "text") return;
    var m = modal({ title: "Explain this more", body: '<p class="muted" style="margin:0">The AI adds one or two new cards right after this one that explain the same idea more slowly, with an example.</p><div class="field"><label>What is unclear? (optional)</label><textarea id="ex_u" placeholder="e.g. students do not see why the sign changes"></textarea></div>', foot: '<button class="btn ghost" data-x>Cancel</button><button class="btn hi" id="ex_go">Explain more</button>' });
    m.querySelector("[data-x]").onclick = m.close;
    $("ex_go").onclick = function () { var u = $("ex_u").value; m.close(); doExpand(i, u); };
  }
  async function doExpand(i, note) {
    var p = lesson.pages[i]; if (busy || !p) return; busy = true; msg("Writing a clearer explanation..."); drawLesson();
    try {
      var r = await ai({ mode: "expand_card", subject: subName(lesson.sid), topic: lesson.tname, subtopic: lesson.sub, card: { title: p.title, body: p.body }, unclear: note || "" });
      var pages = (r && r.pages || []).map(cleanCard).filter(function (x) { return x && x.kind === "text"; });
      if (!pages.length) throw new Error("No explanation came back. Try again.");
      pages.forEach(function (x) { x.sec = p.sec; x.expanded = true; });
      lesson.pages.splice.apply(lesson.pages, [i + 1, 0].concat(pages));
      msg(pages.length + " new card(s) added after card " + (i + 1) + ". Read them, then save.", "ok");
    } catch (e) { msg(e.message, "err"); }
    busy = false; drawLesson();
  }
  function doSketch(i, idea) {
    var p = lesson && lesson.pages[i]; if (!p || busy) return;
    window.QAI_sketch(db, { subject: subName(lesson.sid), topic: lesson.tname, subtopic: lesson.sub, card: { title: p.title, body: p.body }, idea: idea, folder: "l" + (lesson.lid || "new"),
      done: function (url, cap) { lesson.pages.splice(i + 1, 0, { kind: "image", title: "", body: cap || "", media_url: url, sec: p.sec, sketch: true }); drawLesson(); msg("Sketch added after card " + (i + 1) + ". Save when you are ready.", "ok"); } });
  }
  function drawLesson() {
    var el = $("st_res"); if (!el || !lesson) { if (el) el.innerHTML = ""; return; }
    var total = lesson.plan.sections.length, written = lesson.next, nq = quizzes().length, unsaved = lesson.pages.filter(function (p) { return !p.db_id; }).length, pct = Math.round(100 * written / total);
    var complete = written >= total && lesson.quiz;
    var head = '<div class="card"><div class="field"><label>Lesson title</label><input id="ls_t" value="' + esc(lesson.title) + '"></div><div class="field"><label>Summary</label><input id="ls_s" value="' + esc(lesson.summary) + '"></div>' +
      '<div class="prog"><div class="progbar"><i style="width:' + pct + '%"></i></div><b>' + written + " of " + total + " sections written</b> · " + texts().length + " cards · " + nq + " question" + (nq === 1 ? "" : "s") + (unsaved ? ' · <span class="tag y">' + unsaved + " not saved yet</span>" : "") + (complete ? ' · <span class="tag g">Complete</span>' : "") + "</div>" +
      '<div class="outline">' + lesson.plan.sections.map(function (x, i) { return '<div class="ol ' + (i < written ? "done" : "") + '"><span>' + (i < written ? "✓" : (i + 1)) + "</span> " + esc(x.title) + "</div>"; }).join("") + "</div>" +
      '<div class="actions">' + (written < total ? '<button class="btn hi" id="ls_next" ' + (busy ? "disabled" : "") + ">Write the next " + Math.min(LS_BATCH, total - written) + ' sections</button><button class="btn sec" id="ls_all" ' + (busy ? "disabled" : "") + ">Write all remaining</button>" : "") + (busy ? '<button class="btn ghost" id="ls_stop">Stop</button>' : "") +
      '<button class="btn sec" id="ls_quiz" ' + (busy || !written ? "disabled" : "") + ">" + (nq ? "Add more questions" : "Write the questions") + '</button><button class="btn" id="ls_save" ' + (busy || !lesson.pages.length ? "disabled" : "") + ">Save what is ready (hidden)</button></div></div>";
    el.innerHTML = head + lesson.pages.map(function (p, i) {
      var label = p.kind === "quiz" ? "Question" : p.kind === "text" ? "Card" : p.kind === "image" ? (p.sketch ? "Sketch" : "Picture") : p.kind.charAt(0).toUpperCase() + p.kind.slice(1) + " card";
      var sec = p.sec != null && lesson.plan && lesson.plan.sections ? lesson.plan.sections[p.sec] : null, nextIsPic = lesson.pages[i + 1] && lesson.pages[i + 1].kind === "image", hint = "";
      var lastOfSec = !lesson.pages[i + 1] || lesson.pages[i + 1].sec !== p.sec || lesson.pages[i + 1].kind !== "text";
      if (sec && p.kind === "text" && !p.expanded && !nextIsPic && lastOfSec) {
        if (sec.visual === "diagram") hint = '<div class="vh">📐 Suggested sketch: ' + esc(sec.idea) + ' <button class="btn sm hi" data-sk="' + i + '" data-idea="' + esc(sec.idea) + '">Draw it</button></div>';
        else if (sec.visual === "photo") hint = '<div class="vh">📷 A real photo would help here: ' + esc(sec.idea) + " (after saving, add it in Content with Add image)</div>";
      }
      var tools = '<div class="actions" style="margin-top:6px">' + (p.kind === "text" && !busy ? '<button class="btn sec" data-xp="' + i + '">Explain more</button><button class="btn sec" data-sk="' + i + '" data-idea="">Add a sketch</button>' : "") + (p.db_id ? '<span class="tag g">Saved</span>' : '<button class="btn sec" data-pdel="' + i + '">Remove</button>') + (p.expanded ? '<span class="tag">Extra explanation</span>' : "") + "</div>";
      if (p.kind === "image") return '<div class="dq' + (p.db_id ? " saved" : "") + '" data-pi="' + i + '"><b>' + (i + 1) + ". " + label + '</b><div style="margin-top:6px"><img alt="" style="max-width:100%;border:1px solid #e6e0f5;border-radius:12px" src="' + esc(p.media_url || "") + '"></div>' + (p.db_id ? '<div class="savedtxt">' + esc(p.body || "") + "</div>" : '<div class="field"><label>Caption</label><input data-pf="body" value="' + esc(p.body) + '"></div>') + tools + "</div>";
      if (p.db_id) return '<div class="dq saved" data-pi="' + i + '"><b>' + (i + 1) + ". " + label + "</b>" + (p.title ? " · " + esc(p.title) : "") + '<div class="savedtxt rich">' + (p.kind === "quiz" ? esc(p.body).replace(/\n/g, "<br>") + "<br>" + (p.options || []).map(function (o, k) { return String.fromCharCode(65 + k) + ". " + esc(o) + (k === p.correct_index ? "  (correct)" : ""); }).join("<br>") : window.QAI_rich(p.body || "")) + "</div>" + hint + tools + "</div>";
      return '<div class="dq" data-pi="' + i + '"><b>' + (i + 1) + ". " + label + "</b>" + (p.kind === "text" ? '<div class="field"><label>Heading</label><input data-pf="title" value="' + esc(p.title) + '"></div><div class="field"><label>Text (tables: | A | B | lines; lists: - item; tip box: > text)</label><textarea class="tall" data-pf="body">' + esc(p.body) + '</textarea></div><div class="rpv rich">' + window.QAI_rich(p.body) + "</div>" :
        '<div class="field"><label>Question</label><textarea data-pf="body">' + esc(p.body) + '</textarea></div><div class="field"><label>Options, one per line</label><textarea data-pf="options">' + esc(p.options.join("\n")) + '</textarea></div><div class="field"><label>Right option number</label><input data-pf="ci" type="number" min="1" value="' + (p.correct_index + 1) + '"></div><div class="field"><label>Explanation</label><textarea data-pf="explanation">' + esc(p.explanation) + "</textarea></div>") + hint + tools + "</div>";
    }).join("");
  }
  async function saveLesson() {
    if (busy || !lesson) return; var title = $("ls_t").value.trim(); if (!title) return msg("The lesson needs a title.", "err");
    var i, p; for (i = 0; i < lesson.pages.length; i++) { p = lesson.pages[i]; if (!p.db_id && p.kind === "quiz") { var o = p.options.filter(Boolean); if (o.length < 2 || !(p.correct_index >= 0 && p.correct_index < o.length)) return msg("Question " + (i + 1) + " needs 2 or more options and a valid right answer.", "err"); } if (!p.db_id && p.kind === "text" && !String(p.body).trim()) return msg("Card " + (i + 1) + " is empty. Fill it or remove it.", "err"); if (!p.db_id && p.kind === "image" && !p.media_url) return msg("Picture " + (i + 1) + " has no image. Remove it.", "err"); }
    $("ls_save").disabled = true; busy = true;
    var created = false, lid = lesson.lid, sum = $("ls_s").value.trim() || null, reborn = false;
    try {
      if (lid) { var ex2 = await db.from("lessons").select("id").eq("id", lid); if (!(ex2.data || []).length) { lid = null; lesson.lid = null; reborn = true; lesson.pages.forEach(function (pg) { delete pg.db_id; delete pg.position; }); } }
      if (lid) { var up = await db.from("lessons").update({ summary: sum, title: title }).eq("id", lid); if (up.error) throw new Error(up.error.message); }
      else {
        var cnt = await db.from("lessons").select("id", { count: "exact", head: true }).eq("topic_id", lesson.tid);
        var ins = await db.from("lessons").insert({ topic_id: lesson.tid, title: title, summary: sum, lesson_type: "written", sort_order: (cnt.count || 0) + 1, is_published: false }).select("id").single();
        if (ins.error) throw new Error(ins.error.message); lid = ins.data.id; created = true;
      }
      var fresh = [], moves = [];
      lesson.pages.forEach(function (pg, k) {
        var pos = (k + 1) * 10;
        if (pg.db_id) { if (pg.position !== pos) moves.push({ id: pg.db_id, pos: pos }); }
        else fresh.push({ lesson_id: lid, kind: pg.kind, title: pg.kind === "quiz" || pg.kind === "image" ? null : (pg.title || null), body: pg.body, media_url: pg.kind === "image" ? pg.media_url : null, options: pg.kind === "quiz" ? pg.options.filter(Boolean) : null, correct_index: pg.kind === "quiz" ? pg.correct_index : null, explanation: pg.kind === "quiz" ? (pg.explanation || null) : null, position: pos });
      });
      if (fresh.length) { var r = await db.from("lesson_pages").insert(fresh); if (r.error) { if (created) await db.from("lessons").delete().eq("id", lid); throw new Error("Could not save the pages: " + r.error.message + (created ? " (nothing was kept, so you can press Save again)" : "")); } }
      for (i = 0; i < moves.length; i++) { await db.from("lesson_pages").update({ position: moves[i].pos }).eq("id", moves[i].id); }
      await db.from("lesson_plans").delete().eq("lesson_id", lid);
      var pl = await db.from("lesson_plans").insert({ lesson_id: lid, plan: lesson.plan, next_section: lesson.next, quiz_done: lesson.quiz });
      var note = pl.error ? " The outline could not be remembered (run migration 024), so this lesson cannot be continued later." : "";
      await loadAllQuiet(); busy = false; lesson.lid = lid; await resumeLesson(lid);
      var done = lesson.next >= lesson.plan.sections.length && lesson.quiz;
      msg((reborn ? "The lesson had been deleted, so it was created again. " : "") + (done ? "Lesson complete and saved as hidden. Open it in Content to add pictures, then show it to students." : "Saved as hidden. " + lesson.next + " of " + lesson.plan.sections.length + " sections are written; come back and press Continue to write the rest.") + note, pl.error ? "err" : "ok");
    } catch (e) { busy = false; msg(e.message, "err"); drawLesson(); }
  }

  /* ----- student reports ----- */
  async function loadReports() {
    var r = await db.rpc("list_reports"), el = $("st_res"); if (!el) return;
    if (r.error) { el.innerHTML = '<div class="note err">' + esc(r.error.message) + "</div>"; return; }
    el.innerHTML = (r.data || []).map(function (q) {
      return '<div class="dq"><div class="muted">' + esc(q.subject) + (q.topic ? ", " + esc(q.topic) : "") + ' <span class="tag r">' + q.count + " report" + (q.count === 1 ? "" : "s") + "</span>" + (q.published ? "" : ' <span class="tag">Hidden</span>') + "</div><p><b>" + esc(q.text) + "</b></p>" +
        (q.options || []).map(function (o) { return '<div class="opt"><b>' + esc(o.label) + "</b> " + esc(o.text) + (o.correct ? ' <span class="tag g">marked correct</span>' : "") + "</div>"; }).join("") + (q.explanation ? '<p class="muted">' + esc(q.explanation) + "</p>" : "") +
        (q.reasons && q.reasons.length ? '<p class="muted">Students say: ' + q.reasons.map(esc).join(" | ") + "</p>" : "") +
        '<div class="actions"><button class="btn sec" data-rhide="' + q.question_id + '">Hide question</button><button class="btn sec" data-rok="' + q.question_id + '">Looks fine, dismiss</button></div></div>';
    }).join("") || '<div class="empty">No reports. Students can tap "Report a mistake" after a test.</div>';
  }

  /* ----- events ----- */
  root.onclick = async function (e) {
    var b = e.target.closest("button"); if (!b) return; var d = b.dataset, r;
    if (d.tab) { tab = d.tab; draft_clear(); return draw(); }
    if (b.id === "st_ping") { msg("Testing..."); try { var pr = await ai({ mode: "ping", live: true }); msg((pr.key ? "Connected. " : "The function works but has no AI key yet. ") + "Provider: " + pr.provider + ", model: " + pr.model + (pr.ai_ms != null ? ". The AI answered in " + (pr.ai_ms / 1000).toFixed(1) + " seconds" + (pr.model_used && pr.model_used !== pr.model ? " using " + pr.model_used + " (" + pr.model + " did not work)" : "") + "." : "") + (pr.ai_error ? " The AI call failed: " + pr.ai_error : "") + (pr.tried && pr.tried.length && pr.ai_error ? " Tried: " + pr.tried.join(" | ") : "") + (pr.available && pr.available.length ? " Models your key can use: " + pr.available.join(", ") + "." : ""), pr.key && !pr.ai_error ? "ok" : "err"); } catch (e) { msg(e.message, "err"); } return; }
    if (b.id === "st_go") return generate(); if (b.id === "st_stop") { stopFlag = true; return; }
    if (b.id === "st_ex") return extract(); if (b.id === "st_save") return saveDrafts();
    if (b.id === "st_dl") return startLesson(); if (b.id === "ls_save") return saveLesson();
    if (b.id === "ls_next") return runBatches(1); if (b.id === "ls_all") return runBatches(20); if (b.id === "ls_stop") { stopFlag = true; return; } if (b.id === "ls_quiz") return writeQuiz();
    if (d.xp !== undefined) return expandAt(+d.xp);
    if (b.id === "st_next") return nextUnfinished(); if (b.id === "st_restore") return restoreSyllabus(); if (b.id === "st_restart") { var rid = +$("st_pick").value; if (rid) restartAsk(rid); return; } if (d.sk !== undefined) return doSketch(+d.sk, d.idea || "");
    if (d.del) { drafts = drafts.filter(function (x) { return x._id !== +d.del; }); return drawDrafts(); }
    if (d.all !== undefined) { drafts.forEach(function (x) { x.keep = d.all === "1" || (d.all === "ok" && !x.check); }); return drawDrafts(); }
    if (d.pdel !== undefined) { if (lesson.pages[+d.pdel] && !lesson.pages[+d.pdel].db_id) { lesson.pages.splice(+d.pdel, 1); } return drawLesson(); }
    if (d.rhide) { r = await db.from("questions").update({ is_published: false }).eq("id", +d.rhide); if (r.error) return msg(r.error.message, "err"); await db.rpc("resolve_reports", { p_question: +d.rhide }); return loadReports(); }
    if (d.rok) { r = await db.rpc("resolve_reports", { p_question: +d.rok }); if (r.error) return msg(r.error.message, "err"); return loadReports(); }
  };
  async function loadAllQuiet() {
    var q = await pageAll(function () { return db.from("lessons").select("id,title,topic_id,parent_id,is_published").order("sort_order").order("id"); }); LES = q.data || LES;
    var lp = await pageAll(function () { return db.from("lesson_plans").select("lesson_id,plan,next_section,quiz_done").order("lesson_id"); }); LP = {}; (lp.data || []).forEach(function (x) { LP[x.lesson_id] = x; });
    await loadPC(true);
  }
  // how many cards each lesson of the chosen topic already has (loaded per topic, so it never hits the row limit)
  async function loadPC(force) {
    var tid = +(($("st_top") || {}).value || (preset && preset.topic_id) || 0); if (!tid) return;
    var ids = LES.filter(function (x) { return x.topic_id === tid; }).map(function (x) { return x.id; }); if (!ids.length) return;
    if (!force && ids.every(function (i) { return PC[i] !== undefined; })) return;
    var pg = await pageAll(function () { return db.from("lesson_pages").select("lesson_id").in("lesson_id", ids).order("id"); });
    ids.forEach(function (i) { PC[i] = 0; }); (pg.data || []).forEach(function (x) { PC[x.lesson_id] = (PC[x.lesson_id] || 0) + 1; });
  }
  function draft_clear() { drafts = []; lesson = null; }
  root.oninput = root.onchange = function (e) {
    var t = e.target;
    if (lesson && t.id === "ls_t") { lesson.title = t.value; return; }
    if (lesson && t.id === "ls_s") { lesson.summary = t.value; return; }
    if (t.id === "st_sub") { $("st_top").innerHTML = topOpts(+t.value, null, tab === "q" ? "Every topic in this subject" : tab === "x" ? "No topic yet" : ""); if ($("st_l1")) onTopicChange(); return; }
    if (t.id === "st_top" && $("st_l1")) { onTopicChange(); return; }
    if (t.id === "st_l1") { onPickChange(1); return; }
    if (t.id === "st_l2") { onPickChange(2); return; }
    
    var card = t.closest && t.closest("[data-id]");
    if (card && t.dataset.f) { var d = drafts.filter(function (x) { return x._id === +card.dataset.id; })[0]; if (!d) return; var f = t.dataset.f;
      if (f === "keep") { d.keep = t.checked; var c = $("st_cnt"); if (c) c.textContent = drafts.filter(function (x) { return x.keep; }).length + " selected"; }
      else if (f === "correct") { d.correct = t.value; if (d.check) { d.check = false; card.classList.remove("flag"); } } else d[f] = t.value; return; }
    var pc = t.closest && t.closest("[data-pi]");
    if (pc && t.dataset.pf && lesson) { var p = lesson.pages[+pc.dataset.pi], pf = t.dataset.pf; if (pf === "options") p.options = t.value.split("\n").map(function (x) { return x.trim(); }).filter(Boolean); else if (pf === "ci") p.correct_index = (+t.value || 1) - 1; else { p[pf] = t.value; if (pf === "body" && p.kind === "text") { var pv = pc.querySelector && pc.querySelector(".rpv"); if (pv) pv.innerHTML = window.QAI_rich(t.value); } } }
  };
  loadAll();
  return { unmount: function () { stopFlag = true; } };
}};
