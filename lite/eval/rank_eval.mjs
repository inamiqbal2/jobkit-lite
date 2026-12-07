// jobkit lite - measurement: how well does the page's ranking order postings for the fabricated example users?
// It runs the SAME core.js the page runs, on a locally built index.
//
//   node lite/eval/rank_eval.mjs pool   [--index DIR] [--corpus corpus.jsonl]   -> lite/out/eval/<name>.pool.json (postings to label)
//   node lite/eval/rank_eval.mjs score  [--index DIR] [--profile lines]         -> the numbers, from lite/eval/labels/<name>*.json
//
// Labels (lite/eval/labels/<name>.json: {url: 1 or 0}) say whether that fabricated person would plausibly apply.
// They were made by a separate reader that saw the person's example profile and the posting text, never the scores.
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
import * as C from "../site/core.js";
const HERE = path.dirname(fileURLToPath(import.meta.url)), arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const mode = process.argv[2], dir = arg("--index", path.join(HERE, "../out/index")), out = path.join(HERE, "../out/eval");
const J = f => JSON.parse(fs.readFileSync(f, "utf8"));

const man = J(path.join(dir, "manifest.json")), ix = J(path.join(dir, "postings.json")), vj = J(path.join(dir, "vocab.json"));
const vb = fs.readFileSync(path.join(dir, "vectors.bin")), vec = new Int8Array(vb.buffer, vb.byteOffset, vb.byteLength), dim = man.model.dim;
const words = C.unpackWords(new Uint8Array(fs.readFileSync(path.join(dir, "words.bin"))), ix.n);
const vocab = { terms: vj.terms, df: vj.df, id: new Map(vj.terms.map((t, i) => [t, i])) };
const byUrl = new Map(ix.url.map((u, i) => [u, i]));
const personas = J(path.join(HERE, "personas.json"));
// labels come in rounds (<name>.json, <name>.round2.json, ...): later rounds add postings, they never change a label
const labels = name => Object.assign({}, ...fs.readdirSync(path.join(HERE, "labels")).filter(f => f === name + ".json" || (f.startsWith(name + ".round") && f.endsWith(".json"))).sort().reverse().map(f => J(path.join(HERE, "labels", f))));

function setup(name) {
  const p = personas[name], r = J(path.join(out, name + ".lines.json"));
  const keepLine = new Set(C.contentLines(C.cleanLines(r.lines))), lineVecs = r.lines.map((l, k) => keepLine.has(l) ? Float32Array.from(r.vecs[k]) : null).filter(Boolean);
  const placeOk = C.placeMatcher((p.answers.places || "").split(",")), keep = new Uint8Array(ix.n);
  for (let i = 0; i < ix.n; i++) keep[i] = C.skipReason(ix, i, p.answers, placeOk) ? 0 : 1;
  const skills = [], unknown = [];
  for (const [tag, list] of Object.entries(p.skills)) for (const t of list) { const id = vocab.id.get(C.tokens(t).join(" ")); if (id === undefined) unknown.push(t); else skills.push({ term: t, tag, id }); }
  const simResume = C.simAll(vec, dim, C.meanUnit((arg("--profile", "whole") === "lines" ? lineVecs : r.whole.map(v => Float32Array.from(v))))), kw = C.keywordScores(skills, words, vocab, ix.n, ix.n);
  const rank = (yes, no, useKw = true) => { const s = C.scoreAll({ simResume, kw: useKw ? kw : null, keep, vec, dim, yes, no }); return { score: s.score, order: C.rankOrder(s.score, keep) }; };
  return { p, keep, kept: keep.reduce((a, b) => a + b, 0), skills, unknown, simResume, kw, rank };
}
const names = Object.keys(personas).filter(k => !k.startsWith("_"));

if (mode === "pool") {
  // What gets labelled: the top of each ranking the page can produce, the ten "would you apply?" postings, and a
  // random sample of everything that was not skipped (so the measurement is not only about the top).
  const text = new Map(); const cf = arg("--corpus", "");
  if (cf) for (const l of fs.readFileSync(cf, "utf8").split("\n")) if (l) { const r = JSON.parse(l); text.set(r.url, r.text); }
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (const name of names) {
    const s = setup(name), a = s.rank([], [], false), b = s.rank([], []), top = +arg("--top", 40), nr = +arg("--random", 70);
    const pick = new Set([...a.order.slice(0, top), ...b.order.slice(0, top), ...C.pickToAsk(b.order, vec, dim, 10)]);
    const lab = labels(name);
    if (Object.keys(lab).length) {            // second round: the top of the list AFTER the ten answers
      const ask = C.pickToAsk(b.order, vec, dim, 10), c = s.rank(ask.filter(i => lab[ix.url[i]] === 1), ask.filter(i => lab[ix.url[i]] === 0));
      for (const i of c.order.slice(0, top)) pick.add(i);
    }
    const all = b.order.slice(); for (let k = 0; k < nr && all.length; k++) pick.add(all.splice(Math.floor(rnd() * all.length), 1)[0]);
    const rows = [...pick].filter(i => !(ix.url[i] in lab) && (!cf || text.has(ix.url[i]))).map(i => ({ url: ix.url[i], title: ix.title[i], location: ix.loc[i], text: (text.get(ix.url[i]) || "").slice(0, +arg("--chars", 1800)) }));
    rows.sort(() => rnd() - 0.5);
    fs.writeFileSync(path.join(out, name + ".pool.json"), JSON.stringify(rows, null, 1));
    console.log(name, "kept", s.kept, "of", ix.n, "| to label:", rows.length, "| skills not in the word list:", s.unknown.join(", ") || "none");
  }
} else if (mode === "score") {
  for (const name of names) {
    const lab = labels(name); if (!Object.keys(lab).length) { console.log(name, "no labels"); continue; }
    const s = setup(name), ids = Object.keys(lab).map(u => byUrl.get(u)).filter(i => i !== undefined && s.keep[i]);
    const y = i => lab[ix.url[i]], nYes = ids.filter(y).length;
    const a = s.rank([], [], false), b = s.rank([], []), ask = C.pickToAsk(b.order, vec, dim, 10).filter(i => ix.url[i] in lab);
    const c = s.rank(ask.filter(y), ask.filter(i => !y(i)));
    const asked = new Set(ask), rest = ids.filter(i => !asked.has(i));
    const line = (label, r, set) => {
      const top = k => { const t = r.order.filter(i => !asked.has(i) || set === ids).slice(0, k); const known = t.filter(i => ix.url[i] in lab); return `${known.filter(y).length}/${known.length}${known.length < t.length ? " (" + (t.length - known.length) + " unlabelled)" : ""}`; };
      console.log(`  ${label.padEnd(34)} AUC ${C.auc(set.map(i => r.score[i]), set.map(y)).toFixed(2)}   yes in top 10: ${top(10)}   top 20: ${top(20)}   top 40: ${top(40)}`);
    };
    console.log(`${name}: ${s.kept} of ${ix.n} postings not skipped; ${ids.length} labelled, ${nYes} yes (${(100 * nYes / ids.length).toFixed(0)}%). Ten answers: ${ask.filter(y).length} yes, ${ask.filter(i => !y(i)).length} no.`);
    const kwOnly = { score: s.kw, order: C.rankOrder(s.kw, s.keep) };
    line("skills only", kwOnly, ids); line("resume only", a, ids); line("resume + skills", b, ids);
    line("resume + skills (not the ten)", b, rest); line("resume + skills + ten answers", c, rest);
  }
} else console.log("usage: node lite/eval/rank_eval.mjs pool|score [--index DIR] [--corpus FILE]");
