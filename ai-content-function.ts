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

const ask = (system, content, maxTokens, trace) =>
  provider() === "anthropic" ? askAnthropic(system, content, maxTokens) : askGemini(system, content, maxTokens, trace);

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

const LESSON_SYSTEM = `You are an experienced Nigerian teacher writing a short mobile lesson for JAMB students, in the style of Sololearn: one small idea per card.
Rules:
- Follow the official JAMB syllabus. Write ORIGINAL content. Do not copy textbooks or websites.
- 6 to 9 cards in total. Text cards have a short title and a body of at most 80 words, in simple clear language. Put **two stars** around key terms. Use a worked example for calculation topics and a Nigerian example where natural.
- Finish with 2 or 3 quiz cards, each with 3 or 4 options, "correct_index" (starting at 0) and a one-sentence explanation.
- Reply with ONLY valid JSON:
{"title":"","summary":"","pages":[{"kind":"text","title":"","body":""},{"kind":"quiz","body":"","options":["","",""],"correct_index":0,"explanation":""}]}`;

async function makeQuestions(b) {
  const n = Math.min(Math.max(parseInt(b.count) || 10, 1), 15);
  const diff = ["easy", "medium", "hard"].includes(b.difficulty) ? b.difficulty : "mixed";
  const avoid = (Array.isArray(b.avoid) ? b.avoid : []).slice(0, 30).map((x) => one(x, 160)).filter(Boolean);
  let user = `Subject: ${one(b.subject, 80)}\nTopic: ${one(b.topic, 120)}\nNumber of questions: ${n}\nDifficulty: ${diff === "mixed" ? "a mix of easy, medium and hard" : diff}`;
  if (b.note) user += `\nExtra instructions: ${one(b.note, 300)}`;
  if (avoid.length) user += `\nThese questions already exist. Do not repeat or rephrase them:\n- ${avoid.join("\n- ")}`;
  const list = (pickJson(await ask(QUESTION_SYSTEM, user, 6000)).questions || [])
    .map((q) => cleanQuestion(q, true)).filter((q) => q && q.correct).slice(0, n);
  if (!list.length) throw new Error("The AI did not return usable questions. Try again.");
  list.forEach((q) => (q.check = false));
  if (b.verify !== false) {
    const text = list.map((q, i) => `${i + 1}. ${q.question}\nA. ${q.a}\nB. ${q.b}\nC. ${q.c}\nD. ${q.d}`).join("\n\n");
    const ans = (pickJson(await ask(VERIFY_SYSTEM, text, 1500)).answers || []).map((x) => String(x).trim().toUpperCase().slice(0, 1));
    list.forEach((q, i) => { if (ans[i] !== q.correct) q.check = true; });
  }
  return { questions: list, model: model() };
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

async function draftLesson(b) {
  const user = `Subject: ${one(b.subject, 80)}\nTopic: ${one(b.topic, 120)}\nSubtopic (the lesson to write): ${one(b.subtopic, 160)}`;
  const j = pickJson(await ask(LESSON_SYSTEM, user, 3500));
  const pages = [];
  for (const p of j.pages || []) {
    if (p && p.kind === "text" && many(p.body, 900)) {
      pages.push({ kind: "text", title: one(p.title, 80) || null, body: many(p.body, 900) });
    } else if (p && p.kind === "quiz") {
      const options = (Array.isArray(p.options) ? p.options : []).map((x) => one(x, 200)).filter(Boolean).slice(0, 5);
      const ci = parseInt(p.correct_index);
      if (one(p.body, 500) && options.length >= 2 && ci >= 0 && ci < options.length) {
        pages.push({ kind: "quiz", body: one(p.body, 500), options, correct_index: ci, explanation: one(p.explanation, 500) || null });
      }
    }
  }
  if (pages.length < 3) throw new Error("The AI lesson was too short to use. Try again.");
  return { lesson: { title: one(j.title, 120) || one(b.subtopic, 120), summary: one(j.summary, 240), pages }, model: model() };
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
  if (!["questions", "extract", "lesson"].includes(mode)) return fail(400, "Unknown mode.");

  const cost = mode === "questions" && body.verify !== false ? 2 : 1;
  const use = await rpc("ai_use", { p_calls: cost }, auth, apikey);
  if (!use.ok) return fail(429, (use.data && use.data.message) || "Daily AI limit reached.");

  try {
    if (mode === "questions") return json(await makeQuestions(body));
    if (mode === "extract") return json(await extractQuestions(body));
    return json(await draftLesson(body));
  } catch (e) {
    return fail(e.status || 502, e.message || "Something went wrong.");
  }
}

Deno.serve(async (req) => {
  try { return await handler(req); }
  catch (e) { return fail(500, (e && e.message) || "Something went wrong inside the function."); }
});
