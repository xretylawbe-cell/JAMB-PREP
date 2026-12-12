// @ts-nocheck
// Supabase Edge Function: "ai-content"
// Used by the Content Studio in the dashboard. Three jobs:
//   mode "questions": write ORIGINAL JAMB-style questions for a subject and topic,
//                     then (optionally) solve them again independently to flag doubtful answers
//   mode "extract"  : turn pasted text or a PDF of questions you own or may use into clean questions
//   mode "lesson"   : draft a short lesson (cards plus quick questions) for a subtopic
//
// Setup (Supabase > Edge Functions):
//   1. Create a function named  ai-content  and paste this file in. Keep "Verify JWT" ON.
//   2. Add ONE of these secrets (the free one is the default):
//        GEMINI_API_KEY      a free key from Google AI Studio (aistudio.google.com)
//        ANTHROPIC_API_KEY   a paid key, if you ever want Claude instead
//      Optional:  AI_MODEL (name of the model; change it if the default is ever rejected)
//                 AI_PROVIDER ("gemini" or "anthropic"; chosen automatically from the key you added)
// Only signed-in staff can call it, and each person has a daily limit (settings key ai_daily_limit).

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const fail = (status, error) => json({ error }, status);
const env = (k) => Deno.env.get(k) || "";
const provider = () => {
  const p = env("AI_PROVIDER").toLowerCase();
  if (p === "gemini" || p === "anthropic") return p;
  return env("GEMINI_API_KEY") ? "gemini" : env("ANTHROPIC_API_KEY") ? "anthropic" : "gemini";
};
const model = () => env("AI_MODEL") || (provider() === "gemini" ? "gemini-flash-latest" : env("ANTHROPIC_MODEL") || "claude-sonnet-5-5");
const hasKey = () => (provider() === "gemini" ? !!env("GEMINI_API_KEY") : !!env("ANTHROPIC_API_KEY"));

async function rpc(name, args, auth, apikey) {
  const r = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: { apikey: apikey || env("SUPABASE_ANON_KEY"), Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify(args || {}),
  });
  const t = await r.text();
  let j = null;
  try { j = t ? JSON.parse(t) : null; } catch (_e) { /* ignore */ }
  return { ok: r.ok, status: r.status, data: j };
}

function friendly(j, status) {
  const msg = (j && j.error && (typeof j.error === "string" ? j.error : j.error.message)) || "";
  if (/credit balance|billing/i.test(msg)) return "The AI account has no credit left. Add credit, or switch to the free Gemini key.";
  if (status === 401 || /api key not valid|invalid api key|permission_denied/i.test(msg) || (status === 400 && /api key/i.test(msg)))
    return "The AI key is not valid. Check the key in the function secrets.";
  if (status === 403) return "The AI key is not allowed to do this (it may be blocked in your region). Check the key in Google AI Studio.";
  if (status === 404 || /not found for api version|is not found|not supported for generatecontent/i.test(msg))
    return "The AI model name was rejected. Set the AI_MODEL secret to a current model name from Google AI Studio.";
  if (status === 429 || /quota|resource_exhausted/i.test(msg)) return "The free AI limit was reached for now. Wait a minute (or until tomorrow) and try again.";
  if (status >= 500) return "The AI service is having trouble. Try again in a moment.";
  return msg || "The AI request failed (" + status + ").";
}

async function askAnthropic(system, content, maxTokens) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env("ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: model(), max_tokens: maxTokens, system, messages: [{ role: "user", content }] }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(friendly(j, r.status));
  return ((j && j.content) || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}

// Ask Google which models this key can really use (cached while the function stays warm)
let _models = null;
async function usableModels() {
  if (_models) return _models;
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": env("GEMINI_API_KEY") } });
    const j = await r.json();
    const all = ((j && j.models) || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => String(m.name).replace(/^models\//, ""));
    const good = all.filter((n) => /flash/.test(n) && !/(lite|image|tts|live|audio|robotics|embedding|exp|thinking|computer|learnlm)/.test(n));
    const ver = (n) => parseFloat((n.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1]);
    good.sort((x, y) => (/preview/.test(x) - /preview/.test(y)) || ver(y) - ver(x));   // stable first, then newest
    _models = good;
  } catch (_e) { _models = []; }
  return _models;
}

async function geminiOnce(modelName, system, parts, maxTokens, thinkingOff, ms) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modelName) + ":generateContent";
  const cfg = { maxOutputTokens: Math.min(maxTokens, 8000), temperature: 0.7, responseMimeType: "application/json" };
  if (thinkingOff) cfg.thinkingConfig = { thinkingBudget: 0 };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, {
      method: "POST", signal: ctl.signal,
      headers: { "x-goog-api-key": env("GEMINI_API_KEY"), "content-type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts }], generationConfig: cfg }),
    });
    const j = await r.json().catch(() => null);
    return { status: r.status, ok: r.ok, j };
  } catch (e) {
    return { status: e && e.name === "AbortError" ? 408 : 0, ok: false, j: null };
  } finally { clearTimeout(timer); }
}

async function askGemini(system, content, maxTokens, trace) {
  const parts = typeof content === "string"
    ? [{ text: content }]
    : content.map((b) => (b.type === "document" ? { inline_data: { mime_type: b.source.media_type, data: b.source.data } } : { text: b.text }));
  const first = model();
  let queue = [first];
  const started = Date.now();
  let last = null, tried = 0;
  while (queue.length && tried < 4 && Date.now() - started < 100000) {
    const m = queue.shift(); tried++;
    let res = await geminiOnce(m, system, parts, maxTokens, env("AI_THINKING") !== "on", 45000);
    if (!res.ok && res.status === 400 && /thinking/i.test(JSON.stringify(res.j || {}))) res = await geminiOnce(m, system, parts, maxTokens, false, 45000);
    if (res.ok) {
      const j = res.j;
      if (j && j.promptFeedback && j.promptFeedback.blockReason) throw new Error("The AI declined this request. Try different wording.");
      const text = (((j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []))
        .filter((p) => !p.thought).map((p) => p.text || "").join("");
      if (text.trim()) { if (trace) trace.model_used = m; return text; }
      res = { status: 204, ok: false, j: null };        // empty answer: try another model
    }
    if (trace) (trace.tried = trace.tried || []).push(m + ": " + res.status + " " + String((res.j && res.j.error && res.j.error.message) || "").slice(0, 110));
    last = res;
    // wrong key or bad request: another model will not help
    if ([400, 401, 403].includes(res.status)) break;
    // overloaded, missing, rate-limited, timed out: try a different model
    if (!queue.length || tried === 1) {
      const known = await usableModels();
      queue = known.filter((n) => n !== first && !(trace && (trace.tried || []).some((t) => t.startsWith(n + ":")))).slice(0, 3);
    }
  }
  if (last && last.status === 0) throw new Error("Could not reach the AI service. Try again in a moment.");
  if (last && last.status === 408) throw new Error("The AI took too long to answer. Try again, or ask for fewer questions.");
  const detail = last && last.j && last.j.error && last.j.error.message ? " (Google said: " + String(last.j.error.message).slice(0, 140) + ")" : "";
  throw new Error(friendly(last && last.j, last ? last.status : 0) + detail);
}

// Every request carries a maths rule. Lessons, questions and quizzes use LaTeX (the app typesets it beautifully);
// sketches use plain text because a drawing cannot typeset.
const MATH_RULE = `

MATHS FORMAT: write mathematics in LaTeX so that it displays beautifully. Put inline maths between single dollar signs, for example $\\frac{3}{4} + \\frac{1}{4} = 1$, and a standalone equation between double dollar signs on its own line. Use \\times, \\div, \\sqrt{...}, ^{...}, _{...}, \\le, \\ge and \\text{...} for words and units inside a formula (for example $v = 5\\ \\text{m/s}$). Write a number base as a subscript, for example $1011_2$, and percent as \\%. Keep every formula simple and valid, and always close every dollar sign. Never use a dollar sign for money: write amounts in naira, for example ₦5,000. Do not use the | character inside a formula that sits in a table (write \\lvert x \\rvert instead). Do not use LaTeX outside formulas.`;
const MATH_PLAIN = `

MATHS FORMAT: this text goes inside a drawing, so use plain characters only: × ÷ − ± ² ³ √ π θ Δ ≤ ≥ ° and fractions like 3/4. No LaTeX and no dollar signs.`;
const ask = (system, content, maxTokens, trace, plain) =>
  provider() === "anthropic" ? askAnthropic(system + (plain ? MATH_PLAIN : MATH_RULE), content, maxTokens) : askGemini(system + (plain ? MATH_PLAIN : MATH_RULE), content, maxTokens, trace);

function pickJson(text) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error("The AI answer could not be read. Try again.");
  try { return JSON.parse(text.slice(a, b + 1)); }
  catch (_e) { throw new Error("The AI answer could not be read. Try again."); }
}

const one = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const many = (v, max) => String(v == null ? "" : v).replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

function cleanQuestion(q, needFour) {
  if (!q || typeof q !== "object") return null;
  const o = {
    question: one(q.question, 700), a: one(q.a, 300), b: one(q.b, 300), c: one(q.c, 300), d: one(q.d, 300),
    explanation: one(q.explanation, 700),
    difficulty: ["easy", "medium", "hard"].includes(String(q.difficulty).toLowerCase()) ? String(q.difficulty).toLowerCase() : "medium",
  };
  const c = String(q.correct == null ? "" : q.correct).trim().toUpperCase().slice(0, 1);
  o.correct = c && "ABCD".includes(c) ? c : null;
  if (!o.question || !o.a || !o.b) return null;
  if (needFour && (!o.c || !o.d)) return null;
  if (o.correct && !o[o.correct.toLowerCase()]) o.correct = null;   // the right letter must point at a real option
  return o;
}

const QUESTION_SYSTEM = `You are a senior Nigerian secondary-school examiner who writes JAMB UTME multiple-choice questions.
Rules:
- Write ORIGINAL questions that follow the official JAMB syllabus for the subject and topic. Never copy or closely paraphrase real past questions, textbooks or websites.
- Each question has exactly four options A, B, C and D and exactly one correct answer. Wrong options must be plausible but clearly wrong.
- Use clear wording at JAMB level, with Nigerian context where natural. For calculations, make sure the arithmetic is correct and the answer appears among the options.
- Give a short explanation (1 to 3 sentences) that shows why the answer is correct.
- Spread the correct letter fairly across A, B, C and D.
- Reply with ONLY valid JSON and no other text, in this form:
{"questions":[{"question":"","a":"","b":"","c":"","d":"","correct":"A","explanation":"","difficulty":"easy"}]}`;

const VERIFY_SYSTEM = `You are an expert examiner checking multiple-choice questions. For each question, work out the single best answer on your own.
Reply with ONLY valid JSON: {"answers":["A","C"]} with one letter per question, in order.
If a question is flawed (no correct option, more than one correct option, or ambiguous), answer "X" for it.`;

const EXTRACT_SYSTEM = `You convert exam questions from the material you are given into structured data.
Rules:
- Extract only the questions that are actually in the material. Do not invent, add, or rewrite questions. Fix only obvious typing mistakes.
- Convert options to the letters A, B, C and D. If the material has an answer key, use it. If you cannot tell the correct answer, set "correct" to null. Never guess.
- Skip anything that is not a multiple-choice question. Return at most 40 questions.
- Reply with ONLY valid JSON: {"questions":[{"question":"","a":"","b":"","c":"","d":"","correct":"A","explanation":"","difficulty":"medium"}]}`;

const LESSON_SYSTEM = `You are an experienced Nigerian teacher writing a mobile lesson for JAMB students, in the style of Sololearn: one clear idea per card, so that a student who reads it genuinely understands the subtopic.
Rules:
- Follow the official JAMB syllabus. Write ORIGINAL content. Do not copy textbooks or websites.
- Structure, in this order:
  1. One "What you will learn" card: why the subtopic matters and what the student will be able to do afterwards.
  2. 5 to 7 explanation cards. Each has a short title and a body of 60 to 120 words in simple, clear language. Explain the idea step by step (what it is, why or how it works), give a concrete example, and where useful a common mistake to avoid. Use a worked example for calculation topics and a Nigerian example where natural. Put **two stars** around key terms. If a list of points to cover is given, cover every point.
  3. One "Key points" card that sums up the lesson in 3 to 5 short lines.
  4. Then AT LEAST 6 quiz cards (6 to 8). Mix recall, understanding and application, in JAMB style. Each has 4 options, "correct_index" (starting at 0) and a one-sentence explanation of why the answer is right. Test different points; do not repeat a question.
- The lesson must be complete but not bloated: about 8 to 11 text cards at most.
- Reply with ONLY valid JSON:
{"title":"","summary":"","pages":[{"kind":"text","title":"","body":""},{"kind":"quiz","body":"","options":["","","",""],"correct_index":0,"explanation":""}]}`;

const MORE_QUIZ_SYSTEM = `You write extra multiple-choice quiz cards for a JAMB lesson. Write exactly the number asked, each testing a DIFFERENT point from the lesson text and not repeating the questions already listed. Each has 4 options, "correct_index" (starting at 0) and a one-sentence explanation. Reply with ONLY valid JSON: {"pages":[{"kind":"quiz","body":"","options":["","","",""],"correct_index":0,"explanation":""}]}`;

async function makeQuestions(b) {
  const n = Math.min(Math.max(parseInt(b.count) || 10, 1), 15);
  const diff = ["easy", "medium", "hard"].includes(b.difficulty) ? b.difficulty : "mixed";
  const avoidAll = (Array.isArray(b.avoid) ? b.avoid : []).slice(0, 400).map((x) => one(x, 300)).filter(Boolean);
  const base = `Subject: ${one(b.subject, 80)}\nTopic: ${one(b.topic, 120)}\nDifficulty: ${diff === "mixed" ? "a mix of easy, medium and hard" : diff}` + (b.note ? `\nExtra instructions: ${one(b.note, 300)}` : "");
  const run = async (need, extra) => {
    const shown = avoidAll.slice(0, 60).map((x) => "- " + x.slice(0, 110)).join("\n");
    const user = `${base}\nNumber of questions: ${need}` + (shown || extra ? `\nThese questions already exist. Do not repeat or rephrase them, and test different points:\n${shown}${extra || ""}` : "");
    return (pickJson(await ask(QUESTION_SYSTEM, user, 6000)).questions || []).map((q) => cleanQuestion(q, true)).filter((q) => q && q.correct);
  };
  let { kept, removed } = dropDuplicates(await run(n), avoidAll, (q) => q.question);
  if (kept.length < n) {
    try {
      const more = await run(n - kept.length + 2, "\n" + kept.map((q) => "- " + q.question.slice(0, 110)).join("\n"));
      const r2 = dropDuplicates(more, avoidAll.concat(kept.map((q) => q.question)), (q) => q.question);
      kept = kept.concat(r2.kept); removed += r2.removed;
    } catch (_e) { /* keep what we have */ }
  }
  const list = kept.slice(0, n);
  if (!list.length) throw new Error("The AI did not return new questions. They were all repeats of ones you already have. Try another topic or difficulty.");
  list.forEach((q) => (q.check = false));
  if (b.verify !== false) {
    const text = list.map((q, i) => `${i + 1}. ${q.question}\nA. ${q.a}\nB. ${q.b}\nC. ${q.c}\nD. ${q.d}`).join("\n\n");
    const ans = (pickJson(await ask(VERIFY_SYSTEM, text, 1500)).answers || []).map((x) => String(x).trim().toUpperCase().slice(0, 1));
    list.forEach((q, i) => { if (ans[i] !== q.correct) q.check = true; });
  }
  return { questions: list, duplicates_removed: removed, model: model() };
}

async function extractQuestions(b) {
  const text = String(b.text || "");
  const pdf = String(b.pdf_base64 || "");
  if (!text.trim() && !pdf) throw Object.assign(new Error("Paste some questions or choose a PDF first."), { status: 400 });
  if (text.length > 30000) throw Object.assign(new Error("That is too much text for one go. Paste about 40 questions at a time."), { status: 400 });
  if (pdf.length > 6000000) throw Object.assign(new Error("That PDF is too big. Use one under 4 MB, or split it."), { status: 400 });
  const hint = `Subject: ${one(b.subject, 80)}${b.topic ? "\nTopic: " + one(b.topic, 120) : ""}`;
  const content = pdf
    ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: pdf } }, { type: "text", text: hint + "\nExtract the questions from the attached PDF." }]
    : hint + "\n\nMaterial:\n" + text;
  const list = (pickJson(await ask(EXTRACT_SYSTEM, content, 8000)).questions || [])
    .map((q) => cleanQuestion(q, false)).filter(Boolean).slice(0, 40);
  if (!list.length) throw new Error("No questions were found in that material.");
  list.forEach((q) => (q.check = !q.correct));   // no answer key means a person must choose the answer
  return { questions: list, model: model() };
}

function cleanLessonPage(p) {
  if (p && p.kind === "text" && many(p.body, 3000)) return { kind: "text", title: one(p.title, 100) || null, body: many(p.body, 3000) };
  if (p && p.kind === "quiz") {
    const options = (Array.isArray(p.options) ? p.options : []).map((x) => one(x, 200)).filter(Boolean).slice(0, 5);
    const ci = parseInt(p.correct_index);
    if (one(p.body, 500) && options.length >= 2 && ci >= 0 && ci < options.length)
      return { kind: "quiz", body: one(p.body, 500), options, correct_index: ci, explanation: one(p.explanation, 500) || null };
  }
  return null;
}

async function draftLesson(b) {
  const covers = (Array.isArray(b.covers) ? b.covers : []).slice(0, 20).map((x) => one(x, 120)).filter(Boolean);
  let user = `Subject: ${one(b.subject, 80)}\nTopic: ${one(b.topic, 120)}\nSubtopic (the lesson to write): ${one(b.subtopic, 160)}`;
  if (covers.length) user += `\nPoints this lesson must cover:\n- ${covers.join("\n- ")}`;
  const j = pickJson(await ask(LESSON_SYSTEM, user, 6500));
  const pages = (j.pages || []).map(cleanLessonPage).filter(Boolean);
  const texts = pages.filter((p) => p.kind === "text").length;
  if (texts < 4) throw new Error("The AI lesson was too short to use. Try again.");
  // the lesson needs at least 6 questions: ask for the missing ones once
  let quizzes = pages.filter((p) => p.kind === "quiz");
  if (quizzes.length < 6) {
    try {
      const need = 6 - quizzes.length;
      const lessonText = pages.filter((p) => p.kind === "text").map((p) => (p.title ? p.title + ": " : "") + p.body).join("\n").slice(0, 7000);
      const asked = quizzes.map((q) => "- " + q.body).join("\n");
      const more = pickJson(await ask(MORE_QUIZ_SYSTEM, `Write exactly ${need} new quiz cards.\n\nLesson text:\n${lessonText}\n\nQuestions already written:\n${asked || "(none)"}`, 2500));
      for (const x of (more.pages || []).map(cleanLessonPage).filter((q) => q && q.kind === "quiz")) pages.push(x);
    } catch (_e) { /* keep what we have; the teacher is told how many questions there are */ }
  }
  // text cards first, then the questions at the end
  const ordered = [...pages.filter((p) => p.kind === "text"), ...pages.filter((p) => p.kind === "quiz")];
  return { lesson: { title: one(j.title, 120) || one(b.subtopic, 120), summary: one(j.summary, 240), pages: ordered }, model: model() };
}


// ---------- duplicate detection (used for questions and lesson quizzes) ----------
const STOP = new Set("a an the of in on at to is are was were be been for and or which what who whom whose that this these those with by as from it its into than then there their they them his her he she we you i not no do does did can could should would will may might has have had".split(" "));
const toks = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9.\s]/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w));
function similar(a, b) {
  const A = new Set(toks(a)), B = new Set(toks(b));
  if (!A.size || !B.size) return false;
  const numsA = [...A].filter((w) => /\d/.test(w)).sort().join(","), numsB = [...B].filter((w) => /\d/.test(w)).sort().join(",");
  if (numsA && numsB && numsA !== numsB) return false;           // same wording, different numbers = a different question
  let inter = 0; A.forEach((w) => { if (B.has(w)) inter++; });
  const jac = inter / (A.size + B.size - inter), small = Math.min(A.size, B.size);
  return jac >= 0.7 || (small >= 4 && inter / small >= 0.9);
}
function dropDuplicates(list, existing, get) {
  const kept = []; let removed = 0;
  for (const q of list) {
    const text = get(q);
    if (existing.some((e) => similar(text, e)) || kept.some((k) => similar(text, get(k)))) { removed++; continue; }
    kept.push(q);
  }
  return { kept, removed };
}

// ---------- textbook-style lessons, written in small batches ----------
const PLAN_SYSTEM = `You are an experienced Nigerian teacher planning a textbook-style lesson for JAMB students. Produce the PLAN only.
Rules:
- Follow the official JAMB syllabus. Original content only.
- 6 to 9 sections, in a sensible teaching order: start with the core idea or definition, build up step by step, and finish with application and common exam traps.
- Each section has a short title and a "focus": one sentence saying exactly what that section will explain.
- If a list of points to cover is given, every point must appear in some section.
- For each section choose the visual that would help a student most: "table" (comparisons, properties, classifications, formulas side by side), "diagram" (a labelled sketch of a structure, process, graph or apparatus), "photo" (a real photograph would help, e.g. a specimen, landmark or document) or "none". Use "none" when text alone is clearest. Give a one-sentence "idea" for any visual that is not "none".
Reply with ONLY valid JSON: {"title":"","summary":"","sections":[{"title":"","focus":"","visual":"none","idea":""}]}`;

const CARDS_SYSTEM = `You are an experienced Nigerian teacher writing a textbook-style lesson for JAMB students that is read on a PHONE. Write ONLY the sections you are asked for.
Each section is shown as a SERIES of short cards. Split every section into 2 to 4 cards of 40 to 70 words each (about 4 to 6 lines on a phone). Together a section is 150 to 260 words. Give each card a short title: the first card uses the section title, later cards get a short title for their part (for example "How it works", "A worked example", "Common mistake").
Write like a good textbook that a student can learn from without a teacher:
- Open with the idea in plain words, then explain how or why it works, step by step, one idea per card.
- Define each key term clearly and put **two stars** around it the first time it appears.
- Include at least one concrete worked example per section (show the working for any calculation), using a Nigerian or everyday setting where natural. Put a worked example, a tip or a common mistake in a call-out: a line starting with "> ".
- Start the FIRST card title of each section with ONE fitting emoji (for example 🔬, 📐, 🌍). Do not scatter emojis through the text.
- Paragraphs are separated by a blank line. You may also use a short list ("- " lines, or "1. " for ordered steps) and tables.
- A table: every line starts and ends with |, the first line is the header row, the second line is |---|---|, then the rows (2 to 4 columns, up to 7 rows). Put a table in its OWN card together with one short lead-in sentence and nothing else. If a section needs two or more tables, each table gets its own card.
- If a section says "visual: table", include one table in that section. If it says "visual: diagram" or "photo", do NOT describe the picture; just write the explanation (a sketch will be added separately).
- Build on the cards already written; never repeat them. Original wording only. No headings and no other markdown.
Reply with ONLY valid JSON: {"sections":[{"section":1,"cards":[{"title":"","body":""}]}]} where "section" is the number given in the request, with sections in order.`;

const LQUIZ_SYSTEM = `You write JAMB-style multiple-choice questions that check understanding of a lesson. Write exactly the number asked, based only on the lesson text. Mix recall, understanding and application. Each has 4 options with plausible wrong answers, one correct answer ("correct_index" starting at 0) and a one-to-two sentence explanation. Each tests a DIFFERENT point. Never repeat or rephrase a question from the list of existing questions.
Reply with ONLY valid JSON: {"pages":[{"kind":"quiz","body":"","options":["","","",""],"correct_index":0,"explanation":""}]}`;

const EXPAND_SYSTEM = `A teacher says one card of a JAMB lesson does not explain its idea well enough for students. Write 2 to 4 NEW short cards (40 to 70 words each, about 4 to 6 lines on a phone) that will sit right after it and explain THE SAME IDEA more slowly and clearly.
- Start from what the student already knows, then build up step by step.
- Use a simple analogy or an everyday Nigerian example, then a fully worked example with every step shown.
- Paragraphs separated by a blank line, **two stars** around key terms. You may use a small table, a short list ("- " lines) or a call-out line starting "> " for the worked example. Start the title with one fitting emoji.
- Give each card a short title such as "Explaining ... more simply" or "A worked example".
- Do not copy the original card, and do not bring in unrelated topics. If the teacher says what is unclear, focus on exactly that.
Reply with ONLY valid JSON: {"pages":[{"kind":"text","title":"","body":""}]}`;


// ---------- phone-sized cards ----------
// A card holds about 6 lines (at most ~80 words). A table stays together with ONE short lead-in sentence in its own card;
// two or more tables mean two or more cards. Lists and call-outs are never cut in the middle.
const wordsOf = (t) => String(t || "").trim().split(/\s+/).filter(Boolean).length;
const isTableBlock = (b) => { const L = b.split("\n").filter((l) => l.trim()); return L.length > 1 && L.every((l) => /^\s*\|.*\|\s*$/.test(l)); };
const isRichBlock = (b) => isTableBlock(b) || b.split("\n").filter((l) => l.trim()).every((l) => /^\s*([-*•]|\d+[.)]|>)\s*/.test(l));
function splitLongParagraph(p, max) {
  if (wordsOf(p) <= Math.round(max * 1.35)) return [p];
  const sentences = p.replace(/\s+/g, " ").match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [p];
  const out = []; let cur = "";
  for (const sn of sentences) {
    if (cur && wordsOf(cur + sn) > max) { out.push(cur.trim()); cur = ""; }
    cur += sn;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
function enforceCardSize(card, max = 80) {
  const blocks = String(card.body || "").replace(/\r/g, "").split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const groups = []; let cur = [], curW = 0;
  const flush = () => { if (cur.length) groups.push(cur.join("\n\n")); cur = []; curW = 0; };
  for (const raw of blocks) {
    const parts = isRichBlock(raw) ? [raw] : splitLongParagraph(raw, max);
    for (const b of parts) {
      if (isTableBlock(b)) {
        let lead = null;
        if (cur.length && !isRichBlock(cur[cur.length - 1]) && wordsOf(cur[cur.length - 1]) <= 45) lead = cur.pop();
        flush();
        groups.push((lead ? lead + "\n\n" : "") + b);          // the table card: lead-in + table, nothing else
        continue;
      }
      const w = wordsOf(b);
      if (cur.length && curW + w > max) flush();
      cur.push(b); curW += w;
    }
  }
  flush();
  if (!groups.length) return [card];
  return groups.map((body, i) => ({ kind: "text", title: i === 0 ? card.title : (card.title ? `${card.title} · ${i + 1}` : null), body }));
}

const ctx = (b) => `Subject: ${one(b.subject, 80)}\nTopic: ${one(b.topic, 120)}\nSubtopic (the lesson): ${one(b.subtopic, 160)}`;

async function planLesson(b) {
  const covers = (Array.isArray(b.covers) ? b.covers : []).slice(0, 25).map((x) => one(x, 120)).filter(Boolean);
  let user = ctx(b);
  if (covers.length) user += `\nPoints this lesson must cover:\n- ${covers.join("\n- ")}`;
  const j = pickJson(await ask(PLAN_SYSTEM, user, 1500));
  const sections = (j.sections || []).map((x) => ({ title: one(x && x.title, 100), focus: one(x && x.focus, 220), visual: ["table", "diagram", "photo"].includes(x && x.visual) ? x.visual : "none", idea: one(x && x.idea, 240) })).filter((x) => x.title).slice(0, 10);
  if (sections.length < 4) throw new Error("The AI outline was too short. Try again.");
  return { plan: { title: one(j.title, 120) || one(b.subtopic, 120), summary: one(j.summary, 260), sections }, model: model() };
}

async function writeCards(b) {
  const sections = (Array.isArray(b.plan) ? b.plan : []).map((x) => ({ title: one(x && x.title, 100), focus: one(x && x.focus, 220), visual: one(x && x.visual, 10) }));
  const from = Math.max(0, parseInt(b.from) || 0);
  const count = Math.min(Math.max(parseInt(b.count) || 2, 1), 3);
  const want = sections.slice(from, from + count);
  if (!want.length) throw Object.assign(new Error("There are no more sections to write."), { status: 400 });
  const done = (Array.isArray(b.done) ? b.done : []).slice(-4).map((x) => `- ${one(x && x.title, 80)}: ${one(x && x.body, 260)}`).join("\n");
  const user = `${ctx(b)}\nFull outline: ${sections.map((x, i) => `${i + 1}. ${x.title}`).join("; ")}\n` +
    (done ? `Cards already written (do not repeat them):\n${done}\n` : "") +
    `Write these ${want.length} section(s) now, in order:\n` + want.map((x, i) => `${from + i + 1}. ${x.title} — ${x.focus}${x.visual && x.visual !== "none" ? ` (visual: ${x.visual})` : ""}`).join("\n");
  const j = pickJson(await ask(CARDS_SYSTEM, user, 5000));
  let groups = Array.isArray(j.sections) ? j.sections : (Array.isArray(j.pages) ? j.pages.map((p, i) => ({ section: from + i + 1, cards: [p] })) : []);
  const pages = [];
  groups.forEach((g, k) => {
    let idx = parseInt(g && g.section) - 1; if (!(idx >= from && idx < from + want.length)) idx = from + k;
    if (idx >= from + want.length) return;
    const cleaned = (Array.isArray(g && g.cards) ? g.cards : []).map((c) => cleanLessonPage({ kind: "text", title: c && c.title, body: c && c.body })).filter(Boolean);
    cleaned.flatMap((c) => enforceCardSize(c)).forEach((c) => pages.push({ ...c, section: idx }));
  });
  if (!pages.length) throw new Error("The AI did not return a usable section. Try again.");
  return { pages, model: model() };
}

async function lessonQuiz(b) {
  const lesson = String(b.lesson || "").slice(0, 12000);
  if (lesson.length < 200) throw Object.assign(new Error("Write some of the lesson first."), { status: 400 });
  const n = Math.min(Math.max(parseInt(b.count) || 7, 3), 10);
  const existing = (Array.isArray(b.avoid) ? b.avoid : []).slice(0, 400).map((x) => one(x, 300)).filter(Boolean);
  const shown = existing.slice(0, 50).map((x) => "- " + x.slice(0, 110)).join("\n");
  const run = async (need, extra) => (pickJson(await ask(LQUIZ_SYSTEM, `${ctx(b)}\n\nLesson text:\n${lesson}\n\nWrite exactly ${need} questions.${shown || extra ? "\nExisting questions (do not repeat or rephrase):\n" + shown + (extra || "") : ""}`, 3500)).pages || [])
    .map(cleanLessonPage).filter((p) => p && p.kind === "quiz");
  let { kept, removed } = dropDuplicates(await run(n), existing, (q) => q.body);
  if (kept.length < n) {
    try {
      const more = await run(n - kept.length + 1, "\n" + kept.map((q) => "- " + q.body.slice(0, 110)).join("\n"));
      const r2 = dropDuplicates(more, existing.concat(kept.map((q) => q.body)), (q) => q.body);
      kept = kept.concat(r2.kept); removed += r2.removed;
    } catch (_e) { /* keep what we have */ }
  }
  if (!kept.length) throw new Error("The AI could not write new questions. Try again.");
  return { pages: kept.slice(0, n), duplicates_removed: removed, model: model() };
}

async function expandCard(b) {
  const card = b.card || {};
  if (!one(card.body, 3000)) throw Object.assign(new Error("There is no card text to expand."), { status: 400 });
  const user = `${ctx(b)}\n\nThe card that is not clear enough:\nTitle: ${one(card.title, 100)}\n${many(card.body, 3000)}\n` +
    (b.unclear ? `\nWhat the teacher says is unclear: ${one(b.unclear, 400)}\n` : "") + `\nWrite the cards that follow it.`;
  const pages = (pickJson(await ask(EXPAND_SYSTEM, user, 3500)).pages || []).map(cleanLessonPage).filter((p) => p && p.kind === "text").flatMap((c) => enforceCardSize(c)).slice(0, 5);
  if (!pages.length) throw new Error("The AI did not return an explanation. Try again.");
  return { pages, model: model() };
}


// ---------- sketches: the AI draws a simple labelled SVG; we strip anything unsafe before it is ever shown ----------
const SKETCH_SYSTEM = `You draw clean, simple, labelled educational diagrams as SVG for secondary-school students.
Rules:
- Output one <svg> with viewBox="0 0 800 500" and xmlns="http://www.w3.org/2000/svg". The first element is a white <rect> covering the whole picture.
- Allowed elements only: svg, g, defs, marker, rect, circle, ellipse, line, polyline, polygon, path, text, tspan. No script, no style element, no images, no links, no foreignObject.
- Use only these colours: #2a0f6b, #4b1fb0, #f6b400, #0f9d6b, #e5484d, #16213f, #ffffff, #ebe5fa, #cdbff0.
- Text: font-family="sans-serif", font-size 18 to 24, text-anchor and positions chosen so labels never overlap shapes or each other. Put a short title at the top.
- Keep it simple: at most 12 labelled parts, thick strokes (3 to 4), arrows drawn with lines or a marker defined in defs.
- It must be scientifically or factually correct. If you are not sure of a detail, leave it out.
Reply with ONLY valid JSON: {"svg":"<svg ...>...</svg>","caption":"one short sentence describing the picture"}`;

function safeSvg(svg) {
  let t = String(svg || "").trim();
  if (!/^<svg[\s>]/i.test(t) || !/<\/svg>\s*$/i.test(t)) return null;
  if (t.length > 40000) return null;
  if (/<\s*(script|style|foreignObject|iframe|object|embed|image|use|link|a|animate|set|audio|video)[\s>\/]/i.test(t)) return null;
  if (/\son[a-z]+\s*=/i.test(t) || /javascript:/i.test(t) || /data:/i.test(t) || /(xlink:)?href\s*=/i.test(t) || /<!ENTITY|<!DOCTYPE|<\?xml/i.test(t)) return null;
  if (!/xmlns\s*=/.test(t)) t = t.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (!/viewBox\s*=/i.test(t)) t = t.replace(/^<svg/i, '<svg viewBox="0 0 800 500"');
  return t;
}

async function drawSketch(b) {
  const card = b.card || {};
  const idea = one(b.idea, 300);
  if (!one(card.body, 3000) && !idea) throw Object.assign(new Error("Say what the sketch should show."), { status: 400 });
  const user = `${ctx(b)}\n` + (card.title || card.body ? `\nThe lesson card the sketch belongs to:\nTitle: ${one(card.title, 100)}\n${many(card.body, 2500)}\n` : "") + (idea ? `\nWhat the sketch should show: ${idea}\n` : "") + (b.again ? "\nThe teacher did not like the previous drawing. Draw it differently and more clearly.\n" : "");
  const j = pickJson(await ask(SKETCH_SYSTEM, user, 6000, undefined, true));
  const svg = safeSvg(j.svg);
  if (!svg) throw new Error("The AI drawing could not be used safely. Press Draw again.");
  return { svg, caption: one(j.caption, 200), model: model() };
}

async function handler(req) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return fail(405, "Use POST.");
  const auth = req.headers.get("Authorization") || "";
  if (!auth) return fail(401, "Please sign in again.");
  const apikey = req.headers.get("apikey") || "";
  const staff = await rpc("is_academy_staff", {}, auth, apikey);
  if (!staff.ok) return fail(401, "Please sign in again.");
  if (staff.data !== true) return fail(403, "Only staff can use the Content Studio.");
  let pb = null;
  try { pb = await req.clone().json(); } catch (_e) { /* handled below */ }
  if (pb && pb.mode === "ping") {
    const info = { ok: true, provider: provider(), model: model(), key: hasKey() };
    if (hasKey() && pb.live) {
      const t0 = Date.now();
      const trace = {};
      try { await ask("Reply with only this JSON: {\"ok\":true}", "ping", 40, trace); info.ai_ms = Date.now() - t0; }
      catch (e) { info.ai_error = e.message; }
      info.model_used = trace.model_used || null; info.tried = trace.tried || [];
      if (info.ai_error) info.available = (await usableModels()).slice(0, 6);
    }
    return json(info);
  }
  if (!hasKey()) return fail(500, "AI is not set up yet. Add GEMINI_API_KEY (a free key from Google AI Studio) in the Edge Function secrets.");

  let body;
  try { body = await req.json(); } catch (_e) { return fail(400, "Bad request."); }
  const mode = body && body.mode;
  if (!["questions", "extract", "lesson", "lesson_plan", "lesson_cards", "lesson_quiz", "expand_card", "lesson_sketch"].includes(mode)) return fail(400, "Unknown mode.");

  // a lesson is charged once, when its outline is made; writing its sections and questions is free
  const cost = mode === "questions" && body.verify !== false ? 2 : ["lesson_cards", "lesson_quiz"].includes(mode) ? 0 : 1;
  if (cost > 0) {
    const use = await rpc("ai_use", { p_calls: cost }, auth, apikey);
    if (!use.ok) return fail(429, (use.data && use.data.message) || "Daily AI limit reached.");
  }

  try {
    if (mode === "questions") return json(await makeQuestions(body));
    if (mode === "extract") return json(await extractQuestions(body));
    if (mode === "lesson_plan") return json(await planLesson(body));
    if (mode === "lesson_cards") return json(await writeCards(body));
    if (mode === "lesson_quiz") return json(await lessonQuiz(body));
    if (mode === "expand_card") return json(await expandCard(body));
    if (mode === "lesson_sketch") return json(await drawSketch(body));
    return json(await draftLesson(body));
  } catch (e) {
    return fail(e.status || 502, e.message || "Something went wrong.");
  }
}

Deno.serve(async (req) => {
  try { return await handler(req); }
  catch (e) { return fail(500, (e && e.message) || "Something went wrong inside the function."); }
});
