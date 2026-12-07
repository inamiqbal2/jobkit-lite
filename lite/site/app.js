// jobkit lite - the page. All logic that decides anything is in core.js; this file only draws and stores.
// Everything the person enters is kept in this browser's own storage (localStorage) and is never sent anywhere.
// The page downloads: the shared index (same for everybody), and three open libraries + the small model (below).
import * as C from "./core.js";
import * as D from "./docx.js";

const LIBS = {
  mammoth: "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js",          // reads Word files
  pdf: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs",               // reads PDF files
  pdfWorker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs",
  transformers: "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1",               // runs the small model
};
const MODEL = "Xenova/bge-small-en-v1.5";      // must be the model named in the index manifest
const MODEL_REV = "ea104dacec62c0de699686887e3f920caeb4f3e3";      // the exact copy of the model; the same one lite/indexer/embed.py reads
const INDEX = "index/";                        // always the index published beside this page; a link cannot point the page at another one
const KEY = "jobkit-lite-v1";
const STEPS = ["Your resume", "Your answers", "Your skills", "Ten postings", "Your list"];

const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const main = $("#main");

const fresh = () => ({
  v: 1, step: 1, reached: 1, lines: [], fromPdf: false, vecLines: [], vecs: "", whole: "",
  answers: { where: "", places: "", remoteOk: true, years: "", maxYears: "", degree: "", skipDegree: false,
             skipClearance: false, skipCitizen: false, skipNoSponsor: false, skipTypes: [] },
  skills: [], yes: [], no: [], ask: [], tracker: [], build: { url: "", off: {}, bullets: true },
});
let S = fresh();
try { const saved = JSON.parse(localStorage.getItem(KEY) || "null"); if (saved && saved.v === 1) S = Object.assign(fresh(), saved); } catch (e) { /* unreadable storage = start fresh */ }
const save = () => localStorage.setItem(KEY, JSON.stringify(S));

let IX = null, R = null, FE = null, shown = 50, dirty = 0, tab = "list";

// ---------- storage helpers ----------
const packVecs = vs => { const f = new Float32Array(vs.length * 384); vs.forEach((v, i) => f.set(v, i * 384)); let s = ""; const b = new Uint8Array(f.buffer); for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unpackVecs = s => { if (!s) return []; const b = Uint8Array.from(atob(s), c => c.charCodeAt(0)), f = new Float32Array(b.buffer), out = []; for (let i = 0; i < f.length; i += 384) out.push(f.subarray(i, i + 384)); return out; };

// ---------- the shared index ----------
async function loadIndex() {
  const names = ["manifest.json", "postings.json", "vocab.json", "words.bin", "vectors.bin"]; let done = 0;
  const tick = () => { main.innerHTML = `<div class="card"><h2>Getting today's postings</h2><p class="note">About 19 MB, the same list for everybody. ${done} of ${names.length} parts.</p><div class="bar"><i style="width:${100 * done / names.length}%"></i></div></div>`; };
  tick();
  const get = async n => { const r = await fetch(INDEX + n); if (!r.ok) throw new Error(n + ": " + r.status); const v = n.endsWith(".json") ? await r.json() : new Uint8Array(await r.arrayBuffer()); done++; tick(); return v; };
  const [man, p, vocab, words, vec] = await Promise.all(names.map(get));
  if (man.schema !== 2 || man.model.repo !== MODEL) throw new Error("This page and the index do not match (schema " + man.schema + ").");
  if (!p.url.every(u => /^https:\/\//.test(u))) throw new Error("The index holds a link that is not an https link.");
  IX = Object.assign(p, { man, boards: man.boards, dim: man.model.dim, vec: new Int8Array(vec.buffer, vec.byteOffset, vec.byteLength),
    words: C.unpackWords(words, p.n), vocab: { terms: vocab.terms, df: vocab.df, id: new Map(vocab.terms.map((t, i) => [t, i])) } });
  IX.byUrl = new Map(p.url.map((u, i) => [u, i]));
  $("#indexinfo").textContent = `${p.n.toLocaleString()} postings from ${man.boards_answered} employer boards, read ${man.built_at.slice(0, 10)}. Official employer links only.`;
}
function coverageHtml(open) {
  const c = C.coverage(IX.boards, IX.n), row = r => `<li>${esc(r.label)}: ${r.postings ? r.postings.toLocaleString() + " postings from " + r.employers + " employer" + (r.employers > 1 ? "s" : "") : "none"}</li>`;
  return `<details class="card cover" ${open ? "open" : ""}><summary><b>What is in this list, and what is not</b></summary>
    <p>This list is read once a day from the job boards of ${IX.man.boards_answered} employers. It is not every job. <b>If your field is in the second group below, this page will not find you much, and it is better to know that now.</b></p>
    <h3>Mostly these</h3><ul>${c.has.map(row).join("")}</ul>
    <h3>Little or nothing</h3><ul>${c.thin.map(row).join("")}</ul>
    <p class="note">Also missing: most very large employers, hospitals, universities and government agencies, because their job sites cannot be read into one shared list this way. An employer can be in two groups, so the numbers add up to more than ${IX.n.toLocaleString()}.</p></details>`;
}
const employer = i => { const s = IX.boards[IX.b[i]].slug; return decodeURIComponent(s).replace(/[-_]+/g, " ").replace(/\b[a-z]/g, c => c.toUpperCase()); };

// ---------- reading a resume file (in this browser) ----------
async function readFile(file) {
  const buf = await file.arrayBuffer();
  if (/\.docx$/i.test(file.name)) {
    if (!window.mammoth) await new Promise((ok, no) => { const s = document.createElement("script"); s.src = LIBS.mammoth; s.onload = ok; s.onerror = () => no(new Error("Could not load the Word reader.")); document.head.append(s); });
    return { lines: C.cleanLines((await window.mammoth.extractRawText({ arrayBuffer: buf })).value.split(/\n+/)), pdf: false };
  }
  if (/\.pdf$/i.test(file.name)) {
    const pdfjs = await import(LIBS.pdf); pdfjs.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
    const pdf = await pdfjs.getDocument({ data: buf }).promise, rows = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const items = (await (await pdf.getPage(n)).getTextContent()).items.filter(i => i.str !== undefined), page = [];
      for (const it of items) { const y = Math.round(it.transform[5]); let r = page.find(r => Math.abs(r.y - y) <= 2); if (!r) { r = { y, parts: [] }; page.push(r); } r.parts.push({ x: it.transform[4], s: it.str }); }
      page.sort((a, b) => b.y - a.y);
      for (const r of page) rows.push({ text: r.parts.sort((a, b) => a.x - b.x).map(p => p.s).join(" ").replace(/\s+/g, " ") });
    }
    return { lines: C.joinWrapped(rows), pdf: true };
  }
  throw new Error("Please choose a Word file (.docx) or a PDF. An old .doc file must be saved as .docx first.");
}

// ---------- the small model: reads the resume lines, in this browser ----------
async function embed(texts, say) {
  if (!FE) {
    say("Getting the small model (one time, about 34 MB)…", 0);
    const { pipeline } = await import(LIBS.transformers);
    FE = await pipeline("feature-extraction", MODEL, { revision: MODEL_REV, dtype: "q8", progress_callback: p => { if (p.status === "progress" && /onnx/.test(p.file || "")) say("Getting the small model (one time, about 34 MB)…", p.progress / 100); } });
  }
  const out = [];
  for (let i = 0; i < texts.length; i += 8) {
    say(`Reading your resume: line ${i + 1} of ${texts.length}`, i / texts.length);
    out.push(...(await FE(texts.slice(i, i + 8), { pooling: "cls", normalize: true })).tolist().map(v => Float32Array.from(v)));
  }
  return out;
}

// ---------- compute the skips and the ranking from what is stored ----------
function taggedSkills() { return S.skills.map(s => ({ ...s, id: IX.vocab.id.get(s.term) })).filter(s => s.id !== undefined); }
function compute() {
  const a = S.answers, eff = { ...a, anywhere: a.where !== "places" };
  const placeOk = C.placeMatcher((a.places || "").split(/[,;\n]/));
  const keep = new Uint8Array(IX.n), why = new Array(IX.n);
  for (let i = 0; i < IX.n; i++) { why[i] = C.skipReason(IX, i, eff, placeOk); keep[i] = why[i] ? 0 : 1; }
  const lineVecs = unpackVecs(S.vecs), kept = keep.reduce((x, y) => x + y, 0);
  R = { keep, why, kept, lineVecs };
  if (!lineVecs.length || !S.whole) return R;
  const simResume = C.simAll(IX.vec, IX.dim, C.meanUnit(unpackVecs(S.whole))), skills = taggedSkills();
  const idx = urls => urls.map(u => IX.byUrl.get(u)).filter(i => i !== undefined);
  const { score, parts } = C.scoreAll({ simResume, kw: C.keywordScores(skills, IX.words, IX.vocab, IX.n, IX.n), keep, vec: IX.vec, dim: IX.dim, yes: idx([...new Set([...S.yes, ...S.tracker.map(e => e.url).filter(u => u && !S.no.includes(u))])]), no: idx(S.no) });
  Object.assign(R, { simResume, skills, score, parts, order: C.rankOrder(score, keep) });
  dirty = 0;
  return R;
}

// ---------- drawing ----------
const BUILDER = 7;
const TRACKER = 6;                       // the tracker is not a setup step: it is always open, even when the list cannot be loaded
function nav() {
  $("#steps").innerHTML = STEPS.map((t, k) => `<button data-step="${k + 1}" class="${S.step === k + 1 ? "on" : ""}" ${k + 1 > S.reached || !IX ? "disabled" : ""}>${k + 1}. ${t}</button>`).join("")
    + `<button data-step="${TRACKER}" class="${S.step === TRACKER ? "on" : ""}">Your tracker (${S.tracker.length})</button>`
    + `<button data-step="${BUILDER}" class="${S.step === BUILDER ? "on" : ""}" ${S.lines.length ? "" : "disabled"}>Resume builder</button>`;
  $("#steps").querySelectorAll("button").forEach(b => b.onclick = () => go(+b.dataset.step));
}
function go(step) { S.step = step; if (step < TRACKER) S.reached = Math.max(S.reached, step); save(); shown = 50; tab = "list"; draw(); window.scrollTo(0, 0); }
function draw() { nav(); [drawResume, drawAnswers, drawSkills, drawTen, drawList, drawTracker, drawBuilder][S.step - 1](); }
function busy(text, part) { main.innerHTML = `<div class="card"><h2>${esc(text)}</h2><div class="bar"><i style="width:${Math.round((part || 0) * 100)}%"></i></div><p class="note">This happens on your computer. Your resume is not uploaded.</p></div>`; }

function drawResume() {
  const have = S.lines.length > 0;
  main.innerHTML = `${coverageHtml(!have)}<div class="card"><h2>1. Your resume</h2>
    <p>Choose your resume. The page reads it here, on your computer, and splits it into lines. It is not uploaded.</p>
    <label for="file">Word file (.docx) or PDF</label><input type="file" id="file" accept=".docx,.pdf">
    <label for="paste">Or paste the text of your resume</label><textarea id="paste" placeholder="One line of your resume per line"></textarea>
    <div><button class="plain" id="usepaste">Use the pasted text</button></div><p id="err" class="warn" hidden></p></div>
    ${have ? `<div class="card"><h3>Your resume, as ${S.lines.length} lines</h3>
      ${S.fromPdf ? `<p class="warn"><b>Check your lines.</b> A PDF breaks long lines where they wrap on the page. The page has tried to join them, and it can get this wrong. Remove any line that is broken or is not yours, or paste the text instead.</p>` : `<p class="note">Remove any line you do not want used.</p>`}
      <ul class="lines">${S.lines.map((l, k) => `<li><span>${esc(l)}</span><button class="link" data-rm="${k}">remove</button></li>`).join("")}</ul>
      <button class="main" id="next">These lines are right. Continue</button></div>` : ""}`;
  const fail = e => { const el = $("#err"); el.hidden = false; el.textContent = e.message || String(e); };
  const take = (lines, pdf) => { if (!lines.length) return fail(new Error("No text was found. If the file is a scan (a picture of a page), paste the text instead.")); S.lines = lines; S.fromPdf = pdf; S.vecs = ""; S.whole = ""; S.vecLines = []; save(); draw(); };
  $("#file").onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const r = await readFile(f); take(r.lines, r.pdf); } catch (x) { fail(x); } };
  $("#usepaste").onclick = () => take(C.cleanLines($("#paste").value.split(/\n+/)), false);
  main.querySelectorAll("[data-rm]").forEach(b => b.onclick = () => { S.lines.splice(+b.dataset.rm, 1); S.vecs = ""; S.whole = ""; save(); draw(); });
  if (have) $("#next").onclick = async () => {
    const texts = C.contentLines(S.lines);
    if (texts.length < 3) return fail(new Error("There are fewer than three full lines to read. A resume needs a few lines that describe your work."));
    try {
      if (!S.vecs || !S.whole || JSON.stringify(S.vecLines) !== JSON.stringify(texts)) {
        const chunks = C.resumeChunks(S.lines), v = await embed([...chunks, ...texts], busy);       // the whole resume (for the ranking), then each line (for "closest line")
        S.whole = packVecs(v.slice(0, chunks.length)); S.vecs = packVecs(v.slice(chunks.length)); S.vecLines = texts;
      }
      go(2);
    } catch (x) { draw(); fail(new Error("The small model could not be loaded (" + (x.message || x) + "). Check your connection and try again.")); }
  };
}

function drawAnswers() {
  const a = S.answers, chk = (k, label) => `<label class="check"><input type="checkbox" data-k="${k}" ${a[k] ? "checked" : ""}> ${label}</label>`;
  main.innerHTML = `<div class="card"><h2>2. Your answers</h2>
    <p>These are your choices. The page does not decide them for you, and you can change them later. A posting is skipped only by a rule you switch on here, and the list shows every skipped posting with the reason.</p>
    <h3>Where can you work?</h3>
    <label class="check"><input type="radio" name="where" value="any" ${a.where === "any" ? "checked" : ""}> Anywhere</label>
    <label class="check"><input type="radio" name="where" value="places" ${a.where === "places" ? "checked" : ""}> Only in these places:</label>
    <input type="text" id="places" value="${esc(a.places)}" placeholder="Denver, Boulder, Colorado, CO">
    <p class="note">Separate with commas. The page looks for each word in the posting's location, so give the forms employers use: the city, the state name, and the state's two letters in capitals.</p>
    ${chk("remoteOk", "Also keep postings whose location says remote")}
    <h3>Experience and degree</h3>
    <label for="years">Years of work experience you have</label><input type="number" id="years" min="0" max="60" value="${esc(a.years)}">
    <label for="maxYears">Skip a posting when every experience figure in it is above</label><input type="number" id="maxYears" min="0" max="60" value="${esc(a.maxYears)}" placeholder="no limit">
    <p class="note">Leave empty for no limit. Many people set this a few years above what they have.</p>
    <label for="degree">Your highest finished degree</label>
    <select id="degree"><option value="">Choose…</option>${C.DEGREES.map((d, k) => `<option value="${k}" ${String(a.degree) === String(k) ? "selected" : ""}>${d}</option>`).join("")}</select>
    ${chk("skipDegree", "Skip postings that ask for a higher degree than mine (unless they accept equivalent experience)")}
    <h3>Rules some U.S. employers set</h3>
    ${chk("skipClearance", "Skip postings that mention a security clearance")}
    ${chk("skipCitizen", "Skip postings that mention U.S. citizenship or export-control rules")}
    ${chk("skipNoSponsor", "Skip postings that say they do not sponsor visas")}
    <h3>Kinds of work to skip</h3>
    ${Object.entries(C.TYPE_LABELS).map(([k, l]) => `<label class="check"><input type="checkbox" data-type="${k}" ${a.skipTypes.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}
    <p class="note">These rules read the title, the location and a few facts a program pulled from each posting. They can miss things and misread things. Always read the posting itself before you apply.</p>
    <p class="count" id="count"></p>
    <button class="main" id="next">Continue</button></div>`;
  const read = () => {
    a.where = (main.querySelector("input[name=where]:checked") || {}).value || ""; a.places = $("#places").value;
    a.years = $("#years").value; a.maxYears = $("#maxYears").value; a.degree = $("#degree").value;
    main.querySelectorAll("[data-k]").forEach(c => a[c.dataset.k] = c.checked);
    a.skipTypes = [...main.querySelectorAll("[data-type]:checked")].map(c => c.dataset.type);
    save(); compute();
    const ok = a.where === "any" || (a.where === "places" && a.places.trim());
    $("#count").textContent = ok ? `${R.kept.toLocaleString()} of ${IX.n.toLocaleString()} postings stay in your list. ${(IX.n - R.kept).toLocaleString()} are skipped.` : "Choose where you can work to continue.";
    $("#next").disabled = !ok || (a.skipDegree && a.degree === "");
  };
  main.querySelectorAll("input,select").forEach(el => el.oninput = read); read();
  $("#next").onclick = () => go(3);
}

function drawSkills() {
  compute();
  const have = C.resumeSkills(S.vecLines.length ? S.lines : [], IX.vocab, IX.n), haveIds = new Set(have.map(s => s.id));
  const asked = C.askedSkills(R.order.slice(0, 300), IX.b, IX.words, IX.vocab, IX.n, haveIds);
  const tagOf = t => (S.skills.find(s => s.term === t) || {}).tag || "";
  const extra = S.skills.filter(s => !have.some(h => h.term === s.term) && !asked.some(h => h.term === s.term));
  const chips = list => `<div class="chips">${list.map(s => `<button class="chip ${tagOf(s.term)}" data-term="${esc(s.term)}">${esc(s.term)}</button>`).join("")}</div>`;
  main.innerHTML = `<div class="card"><h2>3. Your skills</h2>
    <p>Click a word to mark it. Click again to change it. Leave a word alone if it is not a skill or you are not sure.</p>
    <p class="key"><span class="chip hands">hands-on</span> I do this myself. <span class="chip used">used</span> I have worked with it. <span class="chip never">never</span> I have not done this.</p>
    <p class="note">Postings that mention your hands-on and used skills move up. Postings that mention a "never" skill move down, and the list tells you. Nothing is hidden by this step.</p>
    <h3>Words from your resume that postings also use</h3>${have.length ? chips(have) : `<p class="note">None found.</p>`}
    <h3>Words the postings closest to your resume use often, and your resume does not</h3>${asked.length ? chips(asked) : `<p class="note">None found.</p>`}
    <h3>Add a skill</h3><input type="text" id="add" placeholder="one or two words, for example: load flow"> <button class="plain" id="addb">Add</button>
    <p id="addmsg" class="note"></p>${extra.length ? chips(extra) : ""}
    <button class="main" id="next">Continue</button></div>`;
  const cycle = { "": "hands", hands: "used", used: "never", never: "" };
  main.querySelectorAll(".chip[data-term]").forEach(b => b.onclick = () => {
    const t = b.dataset.term, next = cycle[tagOf(t)]; S.skills = S.skills.filter(s => s.term !== t);
    if (next) S.skills.push({ term: t, tag: next }); save(); b.className = "chip " + next;
  });
  $("#addb").onclick = () => {
    const t = C.tokens($("#add").value).join(" "); if (!t) return;
    if (!IX.vocab.id.has(t)) { $("#addmsg").textContent = `No rule can use "${t}": today's postings do not use it as a word or two-word phrase often enough. It was not added.`; return; }
    if (!tagOf(t)) S.skills.push({ term: t, tag: "hands" }); save(); drawSkills();
  };
  $("#next").onclick = () => { compute(); if (!S.ask.length || !S.ask.some(u => IX.byUrl.has(u))) S.ask = C.pickToAsk(R.order, IX.vec, IX.dim, 10).map(i => IX.url[i]); go(4); };
}

function card(i, rank) {
  const u = IX.url[i], y = S.yes.includes(u), n = S.no.includes(u);
  const st = { skills: R.skills || [], words: IX.words, vec: IX.vec, dim: IX.dim, lineVecs: R.lineVecs, lineTexts: S.vecLines, years: S.answers.years, parts: R.parts };
  return `<div class="card post">${rank ? `<span class="rank">#${rank}</span>` : ""}<h3><a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(IX.title[i])}</a></h3>
    <div class="meta">${esc(employer(i))} · ${esc(IX.loc[i] || "location not given")}${IX.posted[i] ? " · posted " + esc(IX.posted[i]) : ""}</div>
    <ul>${C.reasons(IX, i, st).map(r => `<li>${esc(r)}</li>`).join("")}</ul>
    <div class="yn"><span class="note">Would you apply?</span><button class="yes ${y ? "on" : ""}" data-yn="yes" data-i="${i}">Yes</button><button class="no ${n ? "on" : ""}" data-yn="no" data-i="${i}">No</button>
      ${tracked(u) ? `<span class="note">In your tracker: ${esc(C.STATUSES[tracked(u).status])}${tracked(u).applied ? ", " + esc(tracked(u).applied) : ""}</span>` : `<button class="plain" data-applied="${i}">I applied to this</button>`}
      <button class="plain" data-build="${i}">Make a resume for this</button></div></div>`;
}
const tracked = u => S.tracker.find(e => e.id === u);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const nowIso = () => new Date().toISOString();
function wireYesNo(after) {
  main.querySelectorAll("[data-build]").forEach(b => b.onclick = () => { const i = +b.dataset.build; S.build.url = IX.url[i]; S.build.title = IX.title[i]; S.build.employer = employer(i); go(BUILDER); });
  main.querySelectorAll("[data-applied]").forEach(b => b.onclick = () => {
    const i = +b.dataset.applied;
    S.tracker = C.upsertEntry(S.tracker, { url: IX.url[i], title: IX.title[i], employer: employer(i), loc: IX.loc[i], status: "applied", applied: today() }, nowIso());
    save(); nav(); dirty++;
    const note = document.createElement("span"); note.className = "note"; note.textContent = `In your tracker: Applied, ${today()}`; b.replaceWith(note);
    after();
  });
  main.querySelectorAll("[data-yn]").forEach(b => b.onclick = () => {
    const u = IX.url[+b.dataset.i], k = b.dataset.yn, was = S[k].includes(u);
    S.yes = S.yes.filter(x => x !== u); S.no = S.no.filter(x => x !== u); if (!was) S[k].push(u);
    save(); dirty++;
    b.parentElement.querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b && !was));
    after();
  });
}

function drawTen() {
  if (!R || !R.order) compute();
  const ask = S.ask.map(u => IX.byUrl.get(u)).filter(i => i !== undefined);
  main.innerHTML = `<div class="card"><h2>4. Ten postings</h2>
    <p>Here are ten real postings, picked to be different from each other. Open any of them to read it. Say whether you would apply. Your answers teach the list what you want, and you can keep answering later.</p>
    <p class="count" id="count"></p></div>${ask.map(i => card(i)).join("")}
    <div class="card"><button class="main" id="next">Show my list</button></div>`;
  const count = () => { const k = S.ask.filter(u => S.yes.includes(u) || S.no.includes(u)).length; $("#count").textContent = `${k} of ${ask.length} answered.`; };
  wireYesNo(count); count();
  $("#next").onclick = () => { compute(); go(5); };
}

function drawList() {
  if (!R || !R.order || dirty) compute();
  const skipped = IX.n - R.kept;
  let body;
  if (tab === "list") {
    body = `<p class="note">Best match first. The whole list is here: nothing is cut off at the bottom. Each posting says why it is where it is. Open the posting and read it before you apply.</p>
      <div id="resort"></div>${R.order.slice(0, shown).map((i, k) => card(i, k + 1)).join("")}
      ${shown < R.order.length ? `<button class="main" id="more">Show 50 more (${Math.min(shown, R.order.length).toLocaleString()} of ${R.order.length.toLocaleString()} shown)</button>` : `<p class="note">That is the whole list.</p>`}`;
  } else {
    const q = (window.__skipq || "").toLowerCase(), rows = [];
    for (let i = 0; i < IX.n && rows.length < 200; i++) if (!R.keep[i] && (!q || (IX.title[i] + " " + employer(i) + " " + IX.loc[i]).toLowerCase().includes(q))) rows.push(i);
    body = `<p class="note">These postings were skipped by the rules you set in step 2. Change a rule there to bring them back.</p>
      <input type="text" id="skipq" placeholder="Search skipped postings by title, employer or place" value="${esc(window.__skipq || "")}">
      ${rows.map(i => `<div class="card post"><h3><a href="${esc(IX.url[i])}" target="_blank" rel="noopener noreferrer">${esc(IX.title[i])}</a></h3><div class="meta">${esc(employer(i))} · ${esc(IX.loc[i] || "location not given")}</div><div>${esc(R.why[i])}</div></div>`).join("")}
      <p class="note">${rows.length === 200 ? "Showing the first 200. Search to find others." : rows.length + " shown."}</p>`;
  }
  main.innerHTML = `${coverageHtml(false)}<div class="card"><h2>5. Your list</h2><div class="tabs">
    <button class="plain" data-tab="list">${tab === "list" ? "<b>" : ""}In your list (${R.kept.toLocaleString()})${tab === "list" ? "</b>" : ""}</button>
    <button class="plain" data-tab="skipped">${tab === "skipped" ? "<b>" : ""}Skipped, with reasons (${skipped.toLocaleString()})${tab === "skipped" ? "</b>" : ""}</button></div>
    <p class="note">${S.yes.length} yes and ${S.no.length} no answers so far.</p></div>${body}`;
  main.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { tab = b.dataset.tab; shown = 50; drawList(); });
  if (tab === "list") {
    const bar = () => { $("#resort").innerHTML = dirty ? `<div class="sticky"><span>You gave ${dirty} new answer${dirty > 1 ? "s" : ""}.</span><button class="plain" id="resortb">Re-sort my list</button></div>` : ""; if (dirty) $("#resortb").onclick = () => { compute(); shown = 50; drawList(); window.scrollTo(0, 0); }; };
    wireYesNo(bar); bar();
    if ($("#more")) $("#more").onclick = () => { const y = window.scrollY; shown += 50; drawList(); window.scrollTo(0, y); };
  } else $("#skipq").onchange = e => { window.__skipq = e.target.value; drawList(); };
}

function download(name, text, type) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
// ---------- resume builder: tick lines of your own resume; the gate (docx.js) refuses anything else ----------
function drawBuilder() {
  const b = S.build, i = IX && b.url ? IX.byUrl.get(b.url) : undefined, key = b.url || "general";
  const off = new Set(b.off[key] || []), lineVecs = unpackVecs(S.vecs), close = new Set();
  if (i !== undefined && lineVecs.length) {            // mark (not tick) the lines closest to this posting
    const v = C.postingVec(IX.vec, IX.dim, i);
    S.vecLines.map((t, k) => [C.dot(lineVecs[k], v), t]).sort((x, y) => y[0] - x[0]).slice(0, 8).forEach(x => close.add(x[1]));
  }
  const picked = S.lines.filter(l => !off.has(l));
  main.innerHTML = `<div class="card"><h2>Resume builder</h2>
    <p>${b.url ? `For: <b>${esc(b.title || "")}</b>${b.employer ? " at " + esc(b.employer) : ""}. <button class="link" id="general">Make a general resume instead</button>` : "A general resume, not for one posting. To make one for a posting, press “Make a resume for this” on it in your list."}</p>
    <p><b>Every line in the file is one of your own resume lines, word for word.</b> You choose which lines go in by ticking them. This page does not reword, shorten, join or add anything, and it will not make the file if a line is not exactly yours. To change a line or add one, change your resume in step 1.</p>
    <p class="note">${i !== undefined ? "Lines marked “close to this posting” are the ones the small model finds nearest to it. That is a hint, not a judgement: you decide." : ""} The file keeps your lines in the order of your resume.</p>
    <ul class="lines pick">${S.lines.map((l, k) => `<li><label class="check"><input type="checkbox" data-line="${k}" ${off.has(l) ? "" : "checked"}> <span>${esc(l)}</span>${close.has(l) ? ` <em class="tag">close to this posting</em>` : ""}</label></li>`).join("")}</ul>
    <p class="count" id="bcount"></p>
    <label class="check"><input type="checkbox" id="bullets" ${b.bullets ? "checked" : ""}> Show long lines as bullet points</label>
    <div class="tabs"><button class="main" id="make">Make the Word file</button><button class="plain" id="all">Tick every line</button></div>
    <p id="berr" class="warn" hidden></p><p id="bok" class="note" hidden></p>
    <p class="note">The layout is plain: your name line on top, headings in bold, the rest as text or bullet points. Open the file in Word or Google Docs to adjust how it looks. Read it before you send it.</p></div>`;
  const count = () => { $("#bcount").textContent = `${S.lines.length - off.size} of ${S.lines.length} lines ticked.`; };
  const store = () => { b.off[key] = [...off]; save(); count(); };
  main.querySelectorAll("[data-line]").forEach(c => c.onchange = () => { const l = S.lines[+c.dataset.line]; if (c.checked) off.delete(l); else off.add(l); store(); });
  $("#bullets").onchange = e => { b.bullets = e.target.checked; save(); };
  $("#all").onclick = () => { off.clear(); store(); drawBuilder(); };
  if ($("#general")) $("#general").onclick = () => { b.url = ""; save(); drawBuilder(); };
  count();
  $("#make").onclick = () => {
    const err = $("#berr"), ok = $("#bok"); err.hidden = true; ok.hidden = true;
    try {
      const lines = S.lines.filter(l => !off.has(l)), bytes = D.buildResume(lines, S.lines, { bullets: b.bullets });
      const name = b.url ? D.resumeFileName(b.employer, b.title) : "Resume.docx";
      download(name, bytes, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      ok.hidden = false; ok.textContent = `Made ${name}: ${lines.length} lines, each checked word for word against your resume, before and after the file was written.`;
    } catch (x) {
      err.hidden = false; err.textContent = (x.message || String(x)) + (x.failures && x.failures.length ? " Line: “" + String(x.failures[0]).slice(0, 120) + "”" : "");
    }
  };
}

let trackerMsg = "";
function drawTracker() {
  const t = S.tracker, count = k => t.filter(e => e.status === k).length;
  main.innerHTML = `<div class="card"><h2>Your tracker</h2>
    <p>The jobs you applied to. This is kept in this browser only. <b>Save a backup file now and then</b>: if you clear your browser data or change computers, the backup is the only copy.</p>
    <p class="count">${t.length ? Object.entries(C.STATUSES).filter(([k]) => count(k)).map(([k, l]) => `${count(k)} ${l.toLowerCase()}`).join(" · ") : "Nothing here yet. Press “I applied to this” on a posting in your list, or add one below."}</p>
    <div class="tabs"><button class="plain" id="backup" ${t.length ? "" : "disabled"}>Save a backup file</button>
      <button class="plain" id="csv" ${t.length ? "" : "disabled"}>Save as a spreadsheet file</button>
      <label class="plain filebtn">Bring back a backup file<input type="file" id="restore" accept=".json,application/json" hidden></label></div>
    <p class="note">Bringing back a backup adds to what is here. It never removes an entry; where both have the same job, the more recently changed one is kept.</p>
    ${trackerMsg ? `<p class="warn" id="tmsg">${esc(trackerMsg)}</p>` : ""}</div>
    ${t.map((e, k) => `<div class="card post" data-row="${k}"><h3>${e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.title)}</a>` : esc(e.title)}</h3>
      <div class="meta">${esc([e.employer, e.loc].filter(Boolean).join(" · ") || "added by hand")}${e.url && IX && !IX.byUrl.has(e.url) ? " · no longer in today's list" : ""}</div>
      <div class="trow"><label>Status <select data-f="status">${Object.entries(C.STATUSES).map(([k, l]) => `<option value="${k}" ${e.status === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label>Applied on <input type="date" data-f="applied" value="${esc(e.applied)}"></label>
        <button class="link" data-del="${k}">remove</button></div>
      <label>Notes <input type="text" data-f="notes" value="${esc(e.notes)}" placeholder="who you spoke to, what to do next"></label></div>`).join("")}
    <div class="card"><h3>Add a job you applied to somewhere else</h3>
      <label for="mt">Job title</label><input type="text" id="mt">
      <label for="me">Employer</label><input type="text" id="me">
      <label for="mu">Link to the posting (optional)</label><input type="text" id="mu" placeholder="https://">
      <div><button class="main" id="madd">Add to my tracker</button></div><p id="merr" class="warn" hidden></p></div>`;
  trackerMsg = "";
  main.querySelectorAll("[data-row]").forEach(row => row.querySelectorAll("[data-f]").forEach(el => el.onchange = () => {
    const e = S.tracker[+row.dataset.row]; S.tracker = C.upsertEntry(S.tracker, { ...e, [el.dataset.f]: el.value }, nowIso()); save(); dirty++;
    if (el.dataset.f === "status") drawTracker();
  }));
  main.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
    const e = S.tracker[+b.dataset.del];
    if (confirm(`Remove “${e.title}” from your tracker? This cannot be undone, unless you have a backup file that holds it.`)) { S.tracker = S.tracker.filter(x => x.id !== e.id); save(); dirty++; draw(); }
  });
  $("#backup").onclick = () => download(`jobkit-lite-tracker-${today()}.json`, C.exportTracker(S.tracker, nowIso()), "application/json");
  $("#csv").onclick = () => download(`jobkit-lite-tracker-${today()}.csv`, "\ufeff" + C.trackerCsv(S.tracker), "text/csv");
  $("#restore").onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    try {
      const r = C.importTracker(await f.text(), nowIso()), m = C.mergeTracker(S.tracker, r.entries);
      S.tracker = m.tracker; save(); dirty++;
      trackerMsg = `Backup read: ${m.added} added, ${m.updated} updated from the backup, ${m.kept} already here and left as they are.${r.unreadable ? ` ${r.unreadable} row(s) in the file could not be read and were skipped.` : ""}`;
    } catch (x) { trackerMsg = x.message || String(x); }
    draw();
  };
  $("#madd").onclick = () => {
    const title = $("#mt").value.trim(), url = $("#mu").value.trim(), err = $("#merr");
    const fail = m => { err.hidden = false; err.textContent = m; };
    if (!title) return fail("Enter the job title.");
    if (url && !/^https:\/\//.test(url)) return fail("The link must start with https://. Leave it empty if you do not have one.");
    if (url && tracked(url)) return fail("That link is already in your tracker.");
    S.tracker = C.upsertEntry(S.tracker, { id: url || "manual:" + Date.now(), url, title, employer: $("#me").value.trim(), status: "applied", applied: today() }, nowIso());
    save(); dirty++; draw();
  };
}

$("#erase").onclick = () => { if (confirm(`Erase your resume lines, answers, skills, yes/no answers${S.tracker.length ? ` AND your tracker (${S.tracker.length} jobs)` : ""} from this browser? This cannot be undone.${S.tracker.length ? " Save a backup file of your tracker first if you want to keep it." : ""}`)) { localStorage.removeItem(KEY); location.reload(); } };

loadIndex().then(() => { if ((S.step > 1 && S.step < TRACKER && (!S.vecs || !S.whole)) || (S.step === BUILDER && !S.lines.length)) S.step = 1; draw(); }).catch(e => { S.step = TRACKER; draw(); main.insertAdjacentHTML("afterbegin", `<div class="card"><h2>The list of postings could not be loaded</h2><p>${esc(e.message || e)}</p><p class="note">Try again in a few minutes. Your tracker still works, below.</p></div>`); });
