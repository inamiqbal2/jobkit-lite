// jobkit lite - the logic of the page, with no screen code in it, so the same file runs in the browser and in the
// tests (node lite/tests/test_core.mjs). Nothing here talks to a network.

export const F_CLEAR = 1, F_CITIZEN = 2, F_NOSPON = 4, F_DEG_EQUIV = 8;
export const DEGREES = ["No degree", "Bachelor's", "Master's", "Doctorate"];

// ---------- what the list holds (decided 2026-12-07: keep these boards, and say plainly what they cover) ----------
// Plain names for the employer groups ("packs") of full jobkit. The counts shown on the page are counted from the
// index itself every day, so the statement stays true as the boards change. A test checks every pack has a name.
export const FIELD_LABELS = {
  nuclear_aerospace: "Space, aerospace, defense, nuclear and fusion companies",
  tech_software: "Software and technology companies",
  deeptech_other: "Robotics, energy, climate, quantum and other hardware startups",
  materials_semiconductor: "Materials, batteries, manufacturing and semiconductor companies",
  finance_quant: "Trading firms and finance companies",
  ai_for_science: "AI-for-science labs and scientific software companies",
  nonprofit_social: "Nonprofits and advocacy groups",
  education_general: "Colleges and universities",
  government_public: "Government and public agencies",
  healthcare_clinical: "Hospitals and clinical work (nursing, medicine, therapy)",
  life_sciences_pharma: "Pharma and medical-device companies",
  academic_marine_bio: "Marine and field science, academic research posts",
  business_marketing_sales: "Large general employers (retail, consumer goods, banks, insurers)",
  consulting: "Consulting firms",
};
export const THIN_SHARE = 0.03;      // a group with less than this share of the postings is listed under "little or nothing"
/** From the index manifest: which groups of employers the postings come from, and which groups have little or nothing.
    An employer can sit in two groups, so the counts can add up to more than the total. */
export function coverage(boards, total, labels = FIELD_LABELS) {
  const m = new Map(Object.keys(labels).map(k => [k, { key: k, label: labels[k], postings: 0, employers: 0 }]));
  for (const b of boards) for (const k of b.packs || []) {
    if (!m.has(k)) m.set(k, { key: k, label: k.replace(/_/g, " "), postings: 0, employers: 0 });
    const r = m.get(k); r.postings += b.postings || 0; if (b.postings) r.employers++;
  }
  const all = [...m.values()].sort((a, b) => b.postings - a.postings);
  return { has: all.filter(r => r.postings >= total * THIN_SHARE), thin: all.filter(r => r.postings < total * THIN_SHARE) };
}

// ---------- words (must tokenize exactly like lite/indexer/terms.py) ----------
const TOKEN = /[a-z0-9][a-z0-9+#]*(?:[./&-][a-z0-9+#]+)*/g;
export function tokens(text) {
  return ((text || "").toLowerCase().match(TOKEN) || []).map(t => t.replace(/^[.\-/&]+|[.\-/&]+$/g, "")).filter(Boolean);
}
/** Every word and adjacent two-word phrase of a text -> how often it occurs. */
export function termCounts(text) {
  const w = tokens(text), c = new Map();
  for (let i = 0; i < w.length; i++) {
    c.set(w[i], (c.get(w[i]) || 0) + 1);
    if (i + 1 < w.length) { const b = w[i] + " " + w[i + 1]; c.set(b, (c.get(b) || 0) + 1); }
  }
  return c;
}
/** words.bin -> {off, ids}: posting i contains word ids ids[off[i] .. off[i+1]), sorted. */
export function unpackWords(bytes, n) {
  const off = new Uint32Array(n + 1); let cap = bytes.length, ids = new Uint32Array(cap), k = 0, pos = 0;
  const get = () => { let x = 0, sh = 0, b; do { b = bytes[pos++]; x |= (b & 127) << sh; sh += 7; } while (b >= 128); return x >>> 0; };
  for (let i = 0; i < n; i++) {
    const m = get(); let p = 0;
    for (let j = 0; j < m; j++) { p += get(); ids[k++] = p; }
    off[i + 1] = k;
  }
  return { off, ids: ids.subarray(0, k) };
}
export function hasWord(words, i, id) {
  let lo = words.off[i], hi = words.off[i + 1] - 1; const a = words.ids;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] === id) return true; if (a[m] < id) lo = m + 1; else hi = m - 1; }
  return false;
}

// ---------- resume lines ----------
/** Paragraphs of a Word file, or lines of pasted text -> clean resume lines. */
export function cleanLines(parts) {
  const out = [], seen = new Set();
  for (let s of parts) {
    s = (s || "").replace(/[ \t]+/g, " ").replace(/\s+/g, " ").replace(/^[\s•·▪■●○◦*\-–—]+/, "").trim();
    if (s.length < 2 || seen.has(s)) continue;
    seen.add(s); out.push(s);
  }
  return out;
}
/** PDF text lines break where the page wraps. Join a line to the one before it when it clearly continues it.
    This is a guess; the page always asks the person to check the lines of a PDF. */
export function joinWrapped(rows) {
  const out = [];
  for (const r of rows) {
    const s = r.text.trim(); if (!s) continue;
    const prev = out[out.length - 1];
    const bullet = /^[•·▪■●○◦*\-–—]\s/.test(s);
    if (prev && !bullet && !prev.end && /^[a-z(,;]/.test(s) && prev.text.length > 40) prev.text += " " + s;
    else out.push({ text: s });
    out[out.length - 1].end = /[.!?:]$/.test(s);
  }
  return cleanLines(out.map(o => o.text));
}
/** Lines that say something about the work (not a name, a phone number or a bare heading) - these are read by the model. */
export function contentLines(lines) {
  return lines.filter(s => s.split(" ").length >= 4 && !/@|https?:|linkedin\.com|\(\d{3}\)|\d{3}[.\-]\d{3}[.\-]\d{4}/i.test(s));
}

/** The resume as a few pieces of running text, each short enough for the model to read whole (it reads about 500
    word-pieces at a time). The resume is compared with postings as one document, the way the postings were read.
    Measured in Stage 2 on the Taylor example: this ranks far better than averaging one vector per line.
    (lite/eval/embed_resumes.py repeats this rule; keep the two the same.) */
export function resumeChunks(lines, maxChars = 1200) {
  const out = []; let cur = "";
  for (const l of lines) { if (cur && cur.length + l.length + 1 > maxChars) { out.push(cur); cur = ""; } cur += (cur ? " " : "") + l.slice(0, maxChars); }
  if (cur) out.push(cur);
  return out;
}

// ---------- vectors ----------
export function unit(v) { let s = 0; for (const x of v) s += x * x; s = Math.sqrt(s) || 1; return Float32Array.from(v, x => x / s); }
export function meanUnit(vs) {
  if (!vs.length) return null;
  const m = new Float32Array(vs[0].length);
  for (const v of vs) for (let j = 0; j < m.length; j++) m[j] += v[j];
  return unit(m);
}
/** Similarity of one unit vector to every posting vector (int8, scaled by 127). */
export function simAll(vec, dim, q) {
  const n = vec.length / dim, out = new Float32Array(n);
  for (let i = 0, o = 0; i < n; i++, o += dim) { let s = 0; for (let j = 0; j < dim; j++) s += vec[o + j] * q[j]; out[i] = s / 127; }
  return out;
}
export function postingVec(vec, dim, i) { return unit(vec.subarray(i * dim, (i + 1) * dim)); }
export function dot(a, b) { let s = 0; for (let j = 0; j < a.length; j++) s += a[j] * b[j]; return s; }

// ---------- eligibility: a posting is skipped only by a rule the person set, and always with the reason ----------
const TYPES = {
  intern: [/\bintern(ship)?s?\b|\bco-?op\b|\bapprentice/i, "an internship"],
  contract: [/\bcontract(or)?\b|\btemporary\b|\btemp\b|\bseasonal\b|\bfixed[- ]term\b|\bfreelance/i, "contract or temporary work"],
  parttime: [/\bpart[- ]time\b/i, "part-time"],
  postdoc: [/\bpost-?doc(toral)?\b/i, "a postdoc"],
  lead: [/\b(director|vp|vice president|head of|chief|president|c[etf]o)\b/i, "a director-level or executive role"],
};
export const TYPE_LABELS = { intern: "Internships and co-ops", contract: "Contract, temporary or seasonal work", parttime: "Part-time work", postdoc: "Postdocs", lead: "Director-level and executive roles" };

export function placeMatcher(places) {
  const rx = places.map(p => p.trim()).filter(Boolean).map(p => {
    const esc = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // a short all-capitals entry ("CO", "UK", "NY") must match as capitals, so "CO" does not match "Co." or "Costa Rica"
    return new RegExp("(?<![A-Za-z])" + esc + "(?![A-Za-z])", /^[A-Z]{2,3}$/.test(p) ? "" : "i");
  });
  return loc => rx.some(r => r.test(loc));
}
/** Why posting i is skipped under these answers, or "" when it stays in the list. */
export function skipReason(ix, i, a, placeOk) {
  const title = ix.title[i], loc = ix.loc[i] || "";
  for (const k of a.skipTypes || []) if (TYPES[k] && TYPES[k][0].test(title)) return `The title says it is ${TYPES[k][1]}, which you chose to skip.`;
  if (!a.anywhere && loc) {
    const remote = /remote|anywhere|work from home/i.test(loc);
    if (!(placeOk(loc) || (remote && a.remoteOk))) return `Location is "${loc}", which is not in your places${remote && !a.remoteOk ? " (you left remote work out)" : ""}.`;
  }
  const fl = ix.flags[i];
  if (a.skipClearance && (fl & F_CLEAR)) return "The posting mentions a security clearance, which you chose to skip.";
  if (a.skipCitizen && (fl & F_CITIZEN)) return "The posting mentions U.S. citizenship or export-control rules, which you chose to skip.";
  if (a.skipNoSponsor && (fl & F_NOSPON)) return "The posting says it does not sponsor visas, which you chose to skip.";
  if (a.maxYears != null && a.maxYears !== "" && ix.ymin[i] > +a.maxYears) return `Every experience figure in the posting is ${ix.ymin[i]} years or more; you set your limit at ${a.maxYears}.`;
  if (a.skipDegree && ix.deg[i] > +a.degree && !(fl & F_DEG_EQUIV)) return `The posting asks for a ${DEGREES[ix.deg[i]].toLowerCase()} degree; you have: ${DEGREES[+a.degree].toLowerCase()}.`;
  return "";
}

// ---------- skills ----------
export const SKILL_WEIGHT = { hands: 1, used: 0.5, never: -1 };
/** Drop a single word when a two-word phrase that contains it is already in the list ("monte carlo" makes "carlo" noise). */
function dropParts(list) {
  const inPhrase = new Set(); for (const s of list) if (s.term.includes(" ")) for (const w of s.term.split(" ")) inPhrase.add(w);
  return list.filter(s => s.term.includes(" ") || !inPhrase.has(s.term));
}
/** Words and phrases of the resume that postings also use, most telling first. Not a judgement of skill: a list to tag.
    Words from list-like lines ("Tools: PSS/E, CYME, OpenDSS") come first: that is where people write their skills. */
export function resumeSkills(lines, vocab, n, limit = 45) {
  const listy = new Set();
  for (const l of lines) if ((l.match(/[,;]/g) || []).length >= 4 || /^[^:|]{2,30}:/.test(l)) for (const t of termCounts(l).keys()) listy.add(t);
  const c = new Map(), out = [];                       // phrases are not built across a comma: "pandas, numpy" is two skills
  for (const l of lines) for (const seg of l.split(/[,;:|()]| - /)) for (const [t, f] of termCounts(seg)) c.set(t, (c.get(t) || 0) + f);
  for (const [t, f] of c) {
    if (!t.includes(" ") && [...c.keys()].some(k => k.includes(" ") && k.split(" ").includes(t) && c.get(k) === f && vocab.id.has(k))) continue;   // only ever seen inside a phrase
    const id = vocab.id.get(t); if (id === undefined || /^\d/.test(t) || t.length < 2) continue;
    const share = vocab.df[id] / n;
    out.push({ term: t, id, score: (1 + Math.log(f)) * Math.min(Math.log(1 / share), 3) * (t.includes(" ") ? 1.3 : 1) * (listy.has(t) ? 6 : 1) });
  }
  out.sort((x, y) => y.score - x.score);
  return out.slice(0, limit);
}
/** Words that the postings closest to the resume use far more than postings in general, and the resume does not.
    A word counts once per employer, so one employer's repeated boilerplate cannot fill the list. */
export function askedSkills(top, board, words, vocab, n, have, limit = 30) {
  const c = new Map(), boards = new Map();
  for (const i of top) for (let k = words.off[i]; k < words.off[i + 1]; k++) {
    const id = words.ids[k]; c.set(id, (c.get(id) || 0) + 1);
    let b = boards.get(id); if (!b) boards.set(id, b = new Set()); b.add(board[i]);
  }
  const out = [];
  for (const [id, f] of c) {
    const nb = boards.get(id).size;
    if (have.has(id) || nb < 5 || vocab.df[id] < 30 || /^\d/.test(vocab.terms[id])) continue;
    const lift = (f / top.length) / (vocab.df[id] / n);
    if (lift >= 3) out.push({ term: vocab.terms[id], id, score: Math.log(lift) * nb });
  }
  out.sort((x, y) => y.score - x.score);
  return dropParts(out.slice(0, limit * 2)).slice(0, limit);
}
/** Per posting: the weighted sum of the person's tagged skills it mentions. A rare skill counts more than a common one. */
export function keywordScores(skills, words, vocab, n, count) {
  const out = new Float32Array(count), tag = new Map();
  for (const s of skills) if (SKILL_WEIGHT[s.tag]) tag.set(s.id, SKILL_WEIGHT[s.tag] * Math.log(n / Math.max(vocab.df[s.id], 1)));
  if (!tag.size) return out;
  for (let i = 0; i < count; i++) { let s = 0; for (let k = words.off[i]; k < words.off[i + 1]; k++) { const w = tag.get(words.ids[k]); if (w) s += w; } out[i] = s; }
  return out;
}

// ---------- ranking ----------
function zscore(x, keep) {
  let s = 0, s2 = 0, m = 0;
  for (let i = 0; i < x.length; i++) if (keep[i]) { s += x[i]; s2 += x[i] * x[i]; m++; }
  const mean = m ? s / m : 0, sd = Math.sqrt(Math.max(m ? s2 / m - mean * mean : 0, 1e-12));
  return Float32Array.from(x, v => (v - mean) / sd);
}
export const WEIGHTS = { resume: 1, skills: 0.5, answers: 2, half: 6, no: 0.25 };
/** The score of every posting. Three parts, each put on the same scale across the postings that were not skipped:
    resume  - how close the posting is to the resume (the small model's vectors)
    skills  - the tagged skills the posting mentions (never-skills count against it)
    answers - close to the postings the person said yes to, and a little less close to the ones they said no to.
              A "no" counts for a quarter of a "yes": the no postings come from the top of the list, so they sit
              right beside the good ones, and pushing hard away from them pushes the good ones away too.
              This part starts at nothing and grows with every answer (half strength after WEIGHTS.half answers). */
export function scoreAll(p) {
  const { simResume, kw, keep, vec, dim, yes, no } = p, n = simResume.length, w = p.weights || WEIGHTS;
  const zr = zscore(simResume, keep), zk = kw ? zscore(kw, keep) : null;
  let za = null, lam = 0;
  if (yes.length + no.length > 0) {
    const cy = yes.length ? simAll(vec, dim, meanUnit(yes.map(i => postingVec(vec, dim, i)))) : null;
    const cn = no.length ? simAll(vec, dim, meanUnit(no.map(i => postingVec(vec, dim, i)))) : null;
    const d = new Float32Array(n);
    for (let i = 0; i < n; i++) d[i] = (cy ? cy[i] : 0) - w.no * (cn ? cn[i] : 0);
    za = zscore(d, keep); lam = w.answers * (yes.length + no.length) / (yes.length + no.length + w.half);
  }
  const hasKw = zk && kw.some(v => v !== 0);
  const score = new Float32Array(n);
  for (let i = 0; i < n; i++) score[i] = w.resume * zr[i] + (hasKw ? w.skills * zk[i] : 0) + (za ? lam * za[i] : 0);
  return { score, parts: { resume: zr, skills: hasKw ? zk : null, answers: za, lam } };
}
export function rankOrder(score, keep) {
  const idx = []; for (let i = 0; i < score.length; i++) if (keep[i]) idx.push(i);
  idx.sort((a, b) => score[b] - score[a]);
  return idx;
}
/** The postings to ask yes/no about first: taken from the top of the list, but spread out, so the answers teach
    more than ten near-copies would. Greedy: always the candidate least like the ones already picked. */
export function pickToAsk(order, vec, dim, k = 10, pool = 80, skip = new Set()) {
  const cand = order.filter(i => !skip.has(i)).slice(0, pool); if (!cand.length) return [];
  const vs = cand.map(i => postingVec(vec, dim, i)), picked = [0], far = vs.map(v => 1 - dot(v, vs[0]));
  while (picked.length < Math.min(k, cand.length)) {
    let best = -1, bd = -1;
    for (let j = 0; j < cand.length; j++) if (!picked.includes(j) && far[j] > bd) { bd = far[j]; best = j; }
    picked.push(best);
    for (let j = 0; j < cand.length; j++) far[j] = Math.min(far[j], 1 - dot(vs[j], vs[best]));
  }
  return picked.map(j => cand[j]);
}

// ---------- the plain reason shown with a posting ----------
export function reasons(ix, i, st) {
  const out = [], good = [], bad = [];
  for (const s of st.skills) if (SKILL_WEIGHT[s.tag] && hasWord(st.words, i, s.id)) (s.tag === "never" ? bad : good).push(s.term);
  if (good.length) out.push("Mentions " + good.slice(0, 8).join(", ") + (good.length > 8 ? ` and ${good.length - 8} more` : "") + ".");
  if (bad.length) out.push("Also mentions " + bad.slice(0, 5).join(", ") + ", which you marked as never used.");
  if (st.lineVecs && st.lineVecs.length) {
    const v = postingVec(st.vec, st.dim, i); let b = 0, bs = -2;
    st.lineVecs.forEach((lv, k) => { const s = dot(lv, v); if (s > bs) { bs = s; b = k; } });
    out.push(`Closest line in your resume: “${st.lineTexts[b]}”`);
  }
  if (st.years !== "" && st.years != null && ix.ymax[i] > +st.years)
    out.push(ix.ymin[i] === ix.ymax[i] ? `Asks for ${ix.ymax[i]} years; you entered ${st.years}.` : `Names ${ix.ymin[i]} to ${ix.ymax[i]} years for different things; you entered ${st.years}.`);
  if (st.parts && st.parts.answers && st.parts.lam > 0 && st.parts.answers[i] > 1) out.push("Like postings you said yes to.");
  if (!good.length && !bad.length && st.skills.some(s => SKILL_WEIGHT[s.tag])) out.push("Mentions none of the skills you tagged.");
  return out;
}

// ---------- tracker: what the person applied to, kept in this browser, with a backup file ----------
export const STATUSES = { applied: "Applied", interview: "Interview", offer: "Offer", rejected: "Rejected", withdrawn: "Withdrawn" };
export const TRACKER_FILE = "jobkit-lite-tracker";
const str = (v, max) => (typeof v === "string" ? v : "").slice(0, max);
const isDay = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
/** One tracker entry, with every field checked. The entry keeps its own copy of the title, employer and link, so it
    stays readable after the posting leaves the daily list. Returns null when the entry cannot be used. */
export function cleanEntry(e, now) {
  if (!e || typeof e !== "object") return null;
  const title = str(e.title, 300).trim(), url = str(e.url, 2000);
  if (!title || (url && !/^https:\/\//.test(url))) return null;
  const id = str(e.id, 2100) || url; if (!id) return null;
  return { id, url, title, employer: str(e.employer, 200), loc: str(e.loc, 300), status: e.status in STATUSES ? e.status : "applied",
    applied: isDay(e.applied) ? e.applied : "", notes: str(e.notes, 2000), updated: typeof e.updated === "string" && !isNaN(Date.parse(e.updated)) ? e.updated : now };
}
/** Add an entry, or change fields of the one with the same id. Never removes anything. Returns a new list. */
export function upsertEntry(tracker, entry, now) {
  const e = cleanEntry({ ...entry, updated: now }, now); if (!e) return tracker;
  const k = tracker.findIndex(x => x.id === e.id);
  return k < 0 ? [e, ...tracker] : tracker.map((x, j) => j === k ? e : x);
}
/** The backup file, as text. */
export function exportTracker(tracker, now) {
  return JSON.stringify({ file: TRACKER_FILE, version: 1, saved: now, entries: tracker }, null, 1);
}
/** Read a backup file. Throws a plain-words error when the file is not a jobkit lite tracker backup. */
export function importTracker(text, now) {
  let d; try { d = JSON.parse(text); } catch (x) { throw new Error("This is not a jobkit lite backup file (it could not be read)."); }
  if (!d || d.file !== TRACKER_FILE || !Array.isArray(d.entries)) throw new Error("This is not a jobkit lite tracker backup file.");
  if (d.version !== 1) throw new Error("This backup was made by a newer jobkit lite. Open the newest page and try again.");
  const out = [], seen = new Set(); let bad = 0;
  for (const raw of d.entries) { const e = cleanEntry(raw, now); if (!e || seen.has(e.id)) { bad++; continue; } seen.add(e.id); out.push(e); }
  return { entries: out, unreadable: bad };
}
/** Bring a backup into the tracker. Nothing in the tracker is ever dropped: an entry in both is kept in its newer
    version; an entry only in one of them is kept. Returns {tracker, added, updated, kept}. */
export function mergeTracker(current, incoming) {
  const byId = new Map(current.map(e => [e.id, e])); let added = 0, updated = 0, kept = 0;
  for (const e of incoming) {
    const old = byId.get(e.id);
    if (!old) { byId.set(e.id, e); added++; }
    else if (Date.parse(e.updated) > Date.parse(old.updated)) { byId.set(e.id, e); updated++; }
    else kept++;
  }
  const order = [...current.map(e => e.id), ...incoming.map(e => e.id).filter(id => !current.some(c => c.id === id))];
  return { tracker: order.map(id => byId.get(id)), added, updated, kept };
}
/** The tracker as a spreadsheet file (CSV). A cell that starts with = + - or @ gets a leading ' so a spreadsheet
    program shows it as text and does not run it as a formula. */
export function trackerCsv(tracker) {
  const cell = v => { let t = String(v ?? ""); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const rows = [["Title", "Employer", "Location", "Status", "Applied on", "Notes", "Link"], ...tracker.map(e => [e.title, e.employer, e.loc, STATUSES[e.status], e.applied, e.notes, e.url])];
  return rows.map(r => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Area under the ROC curve: the chance a yes posting is ranked above a no posting (0.5 = coin flip). Used by the tests. */
export function auc(scores, labels) {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[a] - scores[b]); let rank = 0, pos = 0, sum = 0;
  for (let k = 0; k < idx.length;) { let j = k; while (j < idx.length && scores[idx[j]] === scores[idx[k]]) j++;
    const r = (k + j + 1) / 2; for (let m = k; m < j; m++) if (labels[idx[m]]) { sum += r; pos++; } k = j; }
  const neg = idx.length - pos; return pos && neg ? (sum - pos * (pos + 1) / 2) / (pos * neg) : NaN;
}
