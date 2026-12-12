/* math.js: shows formulas written in LaTeX ($6 \div 5$, $x^{2}$, $\frac{a}{b}$ ...) as beautifully typeset maths.
   It loads KaTeX (the same engine used by chat apps and Wikipedia) from a public CDN. If KaTeX cannot load (for example
   when offline) it uses its own built-in formatter, so raw code is never shown. Text outside the maths is only escaped,
   and **bold** is kept. Maths is rendered as soon as KaTeX is ready, even for text that was already on the screen. */
(function () {
  var esc = function (x) { return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var GREEK = { alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω" };
  var SYM = { times: "×", div: "÷", cdot: "·", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼", propto: "∝", infty: "∞", degree: "°", circ: "°", to: "→", rightarrow: "→", Rightarrow: "⇒", leftarrow: "←", Leftarrow: "⇐", leftrightarrow: "↔", Leftrightarrow: "⇔", longrightarrow: "⟶", therefore: "∴", because: "∵", sum: "∑", prod: "∏", int: "∫", partial: "∂", nabla: "∇", angle: "∠", triangle: "△", parallel: "∥", perp: "⊥", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅", neg: "¬", forall: "∀", exists: "∃", cdots: "⋯", ldots: "…", dots: "…", ll: "≪", gg: "≫", mid: "|", lbrace: "{", rbrace: "}", langle: "⟨", rangle: "⟩", lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋", prime: "′", uparrow: "↑", downarrow: "↓", hbar: "ℏ", ell: "ℓ", star: "⋆", ast: "∗", bullet: "•", oplus: "⊕", otimes: "⊗", minus: "−", colon: ":", vert: "|", Vert: "‖", lvert: "|", rvert: "|", lVert: "‖", rVert: "‖", land: "∧", lor: "∨", cong: "≅", simeq: "≃", nless: "≮", ngtr: "≯", Delta_: "Δ" };
  var PUNCT = { ",": "\u2009", ";": "\u2005", ":": "\u2005", "!": "", " ": " ", "%": "%", "$": "$", "{": "{", "}": "}", "&": "&amp;", "_": "_", "#": "#", "|": "‖" };
  var SPACE = { quad: "\u2003", qquad: "\u2003\u2003" };
  var FUNCS = { sin: 1, cos: 1, tan: 1, cot: 1, sec: 1, csc: 1, arcsin: 1, arccos: 1, arctan: 1, sinh: 1, cosh: 1, tanh: 1, log: 1, ln: 1, lg: 1, exp: 1, lim: 1, max: 1, min: 1, det: 1, gcd: 1, mod: 1, sup: 1, inf: 1 };
  var BB = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", P: "ℙ" };
  var TEXTCMD = { text: 1, mathrm: 1, textrm: 1, mbox: 1, operatorname: 1, textit: 1, mathit: 1, mathsf: 1, mathtt: 1, boldsymbol: 1 };

  function conv(s) {
    var i = 0, n = s.length;
    function skipWs() { while (i < n && /\s/.test(s[i])) i++; }
    function ch(c) { return c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? " " : c === "-" ? "−" : c === '"' ? "&quot;" : c; }
    function seq(stop) { var out = ""; while (i < n && s[i] !== stop) out += item(); return out; }
    function group() {
      skipWs();
      if (i >= n) return "";
      if (s[i] === "{") { i++; var h = seq("}"); i++; return h; }
      return atom();
    }
    function atom() { if (i >= n) return ""; if (s[i] === "\\") return command(); var c = s[i++]; return ch(c); }
    function rawGroup() {   // content between [ and ]
      var o = ""; if (s[i] === "[") { i++; while (i < n && s[i] !== "]") o += s[i++]; i++; } return o;
    }
    function item() {
      var c = s[i];
      if (c === "\\") return command();
      if (c === "^") { i++; var g = group(); return g === "°" ? "°" : "<sup>" + g + "</sup>"; }
      if (c === "_") { i++; return "<sub>" + group() + "</sub>"; }
      if (c === "{") { i++; var h = seq("}"); i++; return h; }
      if (c === "}") { i++; return ""; }
      i++; return ch(c);
    }
    function command() {
      i++;                                     // the backslash
      if (i >= n) return "";
      var name = "";
      if (/[a-zA-Z]/.test(s[i])) { while (i < n && /[a-zA-Z]/.test(s[i])) name += s[i++]; }
      else { name = s[i++]; if (name === "\\") return "<br>"; if (Object.prototype.hasOwnProperty.call(PUNCT, name)) return PUNCT[name]; return ch(name); }
      if (GREEK[name]) return GREEK[name];
      if (SPACE[name]) return SPACE[name];
      if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") { var a = group(), b = group(); return '<span class="qfr"><span class="qn">' + a + '</span><span class="qd">' + b + "</span></span>"; }
      if (name === "binom") { var a2 = group(), b2 = group(); return '(<span class="qfr"><span class="qn">' + a2 + '</span><span class="qd">' + b2 + "</span></span>)"; }
      if (name === "sqrt") { skipWs(); var idx = rawGroup(), g = group(); return (idx ? '<sup class="qrt">' + esc(idx) + "</sup>" : "") + '√<span class="qov">' + g + "</span>"; }
      if (TEXTCMD[name]) return group();
      if (name === "mathbf" || name === "textbf" || name === "bf") return "<b>" + group() + "</b>";
      if (name === "mathbb") { var t = group(); return BB[t] || t; }
      if (name === "bar" || name === "overline") return '<span class="qbar">' + group() + "</span>";
      if (name === "underline") return "<u>" + group() + "</u>";
      if (name === "vec" || name === "overrightarrow") return group() + "\u20D7";
      if (name === "hat" || name === "widehat") return group() + "\u0302";
      if (name === "tilde" || name === "widetilde") return group() + "\u0303";
      if (name === "dot") return group() + "\u0307";
      if (name === "ddot") return group() + "\u0308";
      if (name === "left" || name === "right" || name === "big" || name === "Big" || name === "bigg" || name === "Bigg") {
        skipWs(); if (i >= n) return ""; if (s[i] === ".") { i++; return ""; } return atom();
      }
      if (name === "begin" || name === "end") { group(); return ""; }          // matrices, cases, aligned: the lines are kept
      if (name === "displaystyle" || name === "textstyle" || name === "scriptstyle" || name === "limits" || name === "nolimits" || name === "rm" || name === "it") return "";
      if (name === "pmod") return " (mod " + group() + ")";
      if (name === "bmod") return " mod ";
      if (FUNCS[name]) return '<span class="qfn">' + name + "</span>\u2009";
      if (Object.prototype.hasOwnProperty.call(SYM, name)) return SYM[name];
      return "";                                                                  // unknown command: skip it, keep what follows
    }
    return seq("\u0000");
  }

  var KATEX_VERSION = "0.16.11";
  function viaKatex(src, disp) {
    if (typeof window === "undefined" || !window.katex || typeof window.katex.renderToString !== "function") return null;
    try { return window.katex.renderToString(src, { displayMode: !!disp, throwOnError: true, strict: "ignore", trust: false, maxExpand: 1000, maxSize: 50 }); }
    catch (e) { return null; }                                       // invalid TeX: use the fallback formatter instead of red error text
  }
  function mathHtml(src, disp) {
    var k = viaKatex(src, disp);
    if (k) return disp ? '<span class="qkd">' + k + "</span>" : k;
    return '<span class="qm' + (disp ? " qmd" : "") + '" data-tex="' + encodeURIComponent(src) + '" data-d="' + (disp ? 1 : 0) + '">' + conv(src) + "</span>";
  }
  var RE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?!\d)/g;
  function plain(t) { return esc(t).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }
  function inline(text) {
    text = String(text == null ? "" : text);
    var out = "", last = 0, m; RE.lastIndex = 0;
    while ((m = RE.exec(text))) {
      out += plain(text.slice(last, m.index));
      var disp = m[1] !== undefined || m[2] !== undefined, src = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4];
      out += mathHtml(src.trim(), disp);
      last = m.index + m[0].length;
    }
    return out + plain(text.slice(last));
  }

  if (typeof document !== "undefined" && document.head && !document.getElementById("css-qmath")) {
    var st = document.createElement("style"); st.id = "css-qmath";
    st.textContent = ".qm{font-family:'Cambria Math','STIX Two Math','Latin Modern Math',Cambria,Georgia,serif;font-size:1.04em}" +
      ".qm sup,.qm sub{font-size:.72em;line-height:0}.qm .qrt{font-size:.6em}" +
      ".qfr{display:inline-flex;flex-direction:column;vertical-align:middle;text-align:center;margin:0 .18em;font-size:.95em}" +
      ".qfr>.qn{border-bottom:1.5px solid currentColor;padding:0 .25em .06em}.qfr>.qd{padding:.06em .25em 0}" +
      ".qov{border-top:1.5px solid currentColor;padding:0 .12em}.qbar{border-top:1.5px solid currentColor}.qfn{font-style:normal}" +
      ".qmd{display:block;text-align:center;margin:.5em 0;overflow-x:auto}" +
      ".qkd{display:block;overflow-x:auto;overflow-y:hidden}.katex{font-size:1.08em}.katex-display{margin:.6em 0}";
    document.head.appendChild(st);
  }
  // when KaTeX arrives, upgrade any maths that was drawn with the fallback formatter
  function upgrade() {
    if (typeof document === "undefined" || !document.querySelectorAll || !window.katex) return;
    var list = document.querySelectorAll("span.qm[data-tex]");
    for (var i = 0; i < list.length; i++) {
      var el = list[i], src = decodeURIComponent(el.getAttribute("data-tex")), disp = el.getAttribute("data-d") === "1", k = viaKatex(src, disp);
      if (k) { var w = document.createElement("span"); w.innerHTML = disp ? '<span class="qkd">' + k + "</span>" : k; while (w.firstChild) el.parentNode.insertBefore(w.firstChild, el); el.parentNode.removeChild(el); }
    }
  }
  function loadKatex() {
    if (typeof document === "undefined" || !document.head || window.katex || document.getElementById("katex-js")) return;
    var base = "https://cdn.jsdelivr.net/npm/katex@" + KATEX_VERSION + "/dist/";
    var l = document.createElement("link"); l.rel = "stylesheet"; l.id = "katex-css"; l.href = base + "katex.min.css"; document.head.appendChild(l);
    var sc = document.createElement("script"); sc.id = "katex-js"; sc.src = base + "katex.min.js"; sc.async = true; sc.onload = upgrade; sc.onerror = function () { /* stay on the built-in formatter */ };
    document.head.appendChild(sc);
  }
  loadKatex();
  var api = { inline: inline, upgrade: upgrade, has: function (t) { return /\$|\\\(|\\\[/.test(String(t || "")); } };
  if (typeof window !== "undefined") window.QMath = api;
  if (typeof module !== "undefined") module.exports = api;
})();
