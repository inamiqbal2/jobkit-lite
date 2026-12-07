// jobkit lite - tests of the page's logic (site/core.js). No network, no model. Run: node --test lite/tests/
import test from "node:test"; import assert from "node:assert/strict";
import * as C from "../site/core.js";

const ix = { title: ["Power Systems Engineer", "Engineering Intern", "Director of Sales", "Nurse", "Postdoctoral Fellow", "Analyst"],
  loc: ["Denver, CO", "Remote - USA", "London", "", "Costa Mesa, California", "Hybrid"], ymin: [2, 0, 8, 0, 0, 7], ymax: [5, 0, 10, 0, 0, 7],
  deg: [1, 0, 0, 0, 3, 3], flags: [0, 0, C.F_NOSPON, C.F_CLEAR | C.F_CITIZEN, 0, C.F_DEG_EQUIV] };
const base = { anywhere: true, places: "", remoteOk: true, maxYears: "", degree: "2", skipDegree: false, skipTypes: [] };
const skip = (i, a, places = "") => C.skipReason(ix, i, { ...base, ...a }, C.placeMatcher(places.split(",")));

test("nothing is skipped until the person switches a rule on", () => { for (let i = 0; i < 6; i++) assert.equal(skip(i, {}), ""); });
test("every skip carries its reason", () => {
  assert.match(skip(1, { skipTypes: ["intern"] }), /internship/);
  assert.match(skip(2, { skipTypes: ["lead"] }), /director/);
  assert.match(skip(4, { skipTypes: ["postdoc"] }), /postdoc/);
  assert.match(skip(2, { maxYears: "6" }), /8 years or more; you set your limit at 6/);
  assert.equal(skip(0, { maxYears: "4" }), "");                       // lowest figure is 2: stays, the list notes the 5
  assert.match(skip(3, { skipClearance: true }), /clearance/);
  assert.match(skip(3, { skipCitizen: true }), /citizenship/);
  assert.match(skip(2, { skipNoSponsor: true }), /sponsor/);
  assert.match(skip(4, { skipDegree: true }), /doctorate degree; you have: master's/);
  assert.equal(skip(5, { skipDegree: true }), "");                    // doctorate OR equivalent experience: stays
});
test("places: the person's words, matched in the posting's location", () => {
  const a = { anywhere: false };
  assert.equal(skip(0, a, "Denver, Colorado"), "");
  assert.equal(skip(0, a, "CO"), "");
  assert.match(skip(4, a, "CO"), /not in your places/);               // "CO" is not "Costa Mesa" and not "California"
  assert.equal(skip(1, a, "Denver"), "");                             // remote kept
  assert.match(skip(1, { ...a, remoteOk: false }, "Denver"), /left remote work out/);
  assert.equal(skip(3, a, "Denver"), "");                             // no location given: never skipped for location
  assert.match(skip(5, a, "Denver"), /Hybrid/);
});
test("words: same tokens as the index job, and the packed word sets read back", () => {
  assert.deepEqual(C.tokens("Python/SQL, C++ & PSS/E (load-flow)."), ["python/sql", "c++", "pss/e", "load-flow"]);
  const w = C.unpackWords(Uint8Array.from([3, 0, 127, 129, 1, 0, 1, 5]), 3);      // [0,127,256], [], [5]
  assert.deepEqual([...w.ids], [0, 127, 256, 5]); assert.deepEqual([...w.off], [0, 3, 3, 4]);
  assert.ok(C.hasWord(w, 0, 256)); assert.ok(!C.hasWord(w, 1, 5)); assert.ok(C.hasWord(w, 2, 5)); assert.ok(!C.hasWord(w, 0, 5));
});
test("resume lines", () => {
  assert.deepEqual(C.cleanLines(["• Ran  studies", "", "Ran studies", " – Wrote code "]), ["Ran studies", "Wrote code"]);
  const rows = ["Taylor Example", "• Run annual load-flow, short-circuit and hosting-capacity studies for 120", "distribution feeders in PSS/E.", "• Set overcurrent coordination.", "SKILLS"].map(text => ({ text }));
  assert.deepEqual(C.joinWrapped(rows), ["Taylor Example", "Run annual load-flow, short-circuit and hosting-capacity studies for 120 distribution feeders in PSS/E.", "Set overcurrent coordination.", "SKILLS"]);
  assert.deepEqual(C.contentLines(["Taylor Example", "a@b.com | 303.555.0147 | Denver and more", "Wrote the test plan and harness"]), ["Wrote the test plan and harness"]);
});

// a tiny index: 6 postings, 4 dimensions, 3 words
const dim = 4, V = [[1, 0, 0, 0], [0.9, 0.1, 0, 0], [0, 1, 0, 0], [0, 0.9, 0.1, 0], [0, 0, 1, 0], [0.5, 0.5, 0, 0]].map(C.unit);
const vec = Int8Array.from(V.flatMap(v => [...v].map(x => Math.round(x * 127))));
const vocab = { terms: ["python", "sales", "sql"], df: [3, 2, 1], id: new Map([["python", 0], ["sales", 1], ["sql", 2]]) };
const words = { off: Uint32Array.from([0, 2, 3, 4, 4, 4, 5]), ids: Uint32Array.from([0, 2, 0, 1, 1, 0]) };   // 0:{python,sql} 1:{python} 2:{sales} 3:{} 4:{} 5:{python}... 
const keep = Uint8Array.from([1, 1, 1, 1, 1, 1]);
test("ranking: resume first, skills move postings, answers move them more", () => {
  const simResume = C.simAll(vec, dim, C.unit([1, 0, 0, 0]));
  assert.ok(Math.abs(simResume[0] - 1) < 0.02 && Math.abs(simResume[2]) < 0.02);
  const r0 = C.scoreAll({ simResume, kw: null, keep, vec, dim, yes: [], no: [] });
  assert.deepEqual(C.rankOrder(r0.score, keep).slice(0, 2), [0, 1]); assert.equal(r0.parts.answers, null);
  const kw = C.keywordScores([{ id: 1, tag: "hands" }, { id: 0, tag: "never" }], words, vocab, 6, 6);
  assert.ok(kw[2] > 0 && kw[0] < 0 && kw[4] === 0);                   // has the hands-on skill / has the never skill / neither
  const yes = C.scoreAll({ simResume, kw: null, keep, vec, dim, yes: [2], no: [0] });
  assert.ok(yes.score[3] - yes.score[1] > r0.score[3] - r0.score[1], "a posting like the yes one gains on a posting like the no one");
  const onlyNo = C.scoreAll({ simResume, kw: null, keep, vec, dim, yes: [], no: [0] });
  assert.ok(yes.score[3] - yes.score[1] > onlyNo.score[3] - onlyNo.score[1], "a yes moves the list more than a no");
  assert.ok(yes.parts.lam > 0 && yes.parts.lam < C.WEIGHTS.answers);
  const skipped = Uint8Array.from([0, 1, 1, 1, 1, 1]);
  assert.ok(!C.rankOrder(r0.score, skipped).includes(0));
});
test("the ten postings to ask about are spread out, and never repeat", () => {
  const picks = C.pickToAsk([0, 1, 5, 2, 3, 4], vec, dim, 3);
  assert.equal(new Set(picks).size, 3); assert.equal(picks[0], 0);
  assert.ok(!picks.includes(1), "the near-copy of the first pick is not asked");
});
test("reasons name the matched skills and the never-skills, and say when nothing matched", () => {
  const st = { skills: [{ term: "python", id: 0, tag: "hands" }, { term: "sql", id: 2, tag: "never" }], words, vec, dim, lineVecs: [C.unit([1, 0, 0, 0])], lineTexts: ["Wrote Python"], years: "4" };
  const r = C.reasons({ ymin: [2, 0, 0, 0, 0, 0], ymax: [6, 0, 0, 0, 0, 0] }, 0, st);
  assert.ok(r.some(x => x.startsWith("Mentions python")) && r.some(x => /sql, which you marked as never used/.test(x)) && r.some(x => /Wrote Python/.test(x)) && r.some(x => /2 to 6 years/.test(x)));
  assert.ok(C.reasons({ ymin: [0, 0, 0, 0], ymax: [0, 0, 0, 0] }, 3, st).some(x => /none of the skills/.test(x)));
});
test("suggested skills: from skill-list lines first, never across a comma, one employer cannot fill the list", () => {
  const v = { terms: ["numpy", "pandas", "pandas numpy", "python", "wrote"], df: [5, 5, 5, 30, 5], id: new Map([["numpy", 0], ["pandas", 1], ["pandas numpy", 2], ["python", 3], ["wrote", 4]]) };
  const s = C.resumeSkills(["Wrote the harness that validates the engine", "Programming: Python, pandas, numpy"], v, 100).map(x => x.term);
  assert.ok(!s.includes("pandas numpy")); assert.ok(s.indexOf("python") < s.indexOf("wrote"));
  const w2 = { off: Uint32Array.from([0, 1, 2, 3, 4, 5, 6]), ids: Uint32Array.from([0, 0, 0, 0, 0, 0]) }, vv = { terms: ["firmware"], df: [40] };
  assert.equal(C.askedSkills([0, 1, 2, 3, 4, 5], [7, 7, 7, 7, 7, 7], w2, vv, 30000, new Set()).length, 0);          // six postings, one employer
  assert.equal(C.askedSkills([0, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6], w2, vv, 30000, new Set())[0].term, "firmware");
});
test("the resume is read as a few whole pieces, none longer than the model can read", () => {
  const c = C.resumeChunks(["a".repeat(700), "b".repeat(700), "c".repeat(100), "d".repeat(5000)]);
  assert.equal(c.length, 3); assert.ok(c.every(x => x.length <= 1200)); assert.ok(c[1].startsWith("b") && c[1].endsWith("c"));
});
test("the page says what the list holds: counted from the index, thin groups named, every pack has a plain name", async () => {
  const boards = [{ packs: ["tech_software"], postings: 900 }, { packs: ["tech_software", "finance_quant"], postings: 90 }, { packs: ["government_public"], postings: 10 }, { packs: ["tech_software"], postings: 0 }];
  const c = C.coverage(boards, 1000);
  assert.deepEqual(c.has.map(r => [r.key, r.postings, r.employers]), [["tech_software", 990, 2], ["finance_quant", 90, 1]]);
  assert.ok(c.thin.some(r => r.key === "government_public" && r.postings === 10));
  assert.ok(c.thin.some(r => r.key === "healthcare_clinical" && r.postings === 0), "a field with no postings is still named");
  const fs = await import("node:fs"), dir = new URL("../../system/engine/registries/packs/", import.meta.url);
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith(".json"))) { const k = JSON.parse(fs.readFileSync(new URL(f, dir), "utf8")).pack || f.slice(0, -5); assert.ok(C.FIELD_LABELS[k], "no plain name for pack " + k); }
});
const T0 = "2026-12-07T10:00:00.000Z", T1 = "2026-12-08T10:00:00.000Z";
const E1 = { url: "https://example.com/jobs/1", title: "Power Systems Engineer", employer: "Example Utility", loc: "Denver, CO", status: "applied", applied: "2026-12-07", notes: 'Said "call back", then\nwait' };
test("tracker: add, change, and nothing is lost", () => {
  let t = C.upsertEntry([], E1, T0);
  assert.equal(t.length, 1); assert.equal(t[0].id, E1.url); assert.equal(t[0].updated, T0);
  t = C.upsertEntry(t, { ...t[0], status: "interview" }, T1);
  assert.equal(t.length, 1); assert.equal(t[0].status, "interview"); assert.equal(t[0].updated, T1); assert.equal(t[0].notes, E1.notes);
  t = C.upsertEntry(t, { id: "manual:1", title: "Applied by email", status: "applied" }, T1);
  assert.equal(t.length, 2); assert.equal(t[0].url, "");
  assert.equal(C.upsertEntry(t, { title: "", url: "https://x.example" }, T1).length, 2);            // no title: not added
  assert.equal(C.upsertEntry(t, { title: "Bad link", url: "javascript:alert(1)" }, T1).length, 2);   // only https links
  assert.equal(C.cleanEntry({ title: "A", url: "https://a.example/1", status: "hired!!" }, T0).status, "applied");
});
test("tracker: export then import gives back the same tracker", () => {
  let t = C.upsertEntry([], E1, T0); t = C.upsertEntry(t, { id: "manual:1", title: "Applied by email, ünïcode ✓", status: "rejected", applied: "2026-11-30" }, T1);
  const back = C.importTracker(C.exportTracker(t, T1), "2027-01-01T00:00:00.000Z");
  assert.deepEqual(back.entries, t); assert.equal(back.unreadable, 0);
  assert.deepEqual(C.mergeTracker([], back.entries).tracker, t);                                      // into an empty browser: identical
  const again = C.mergeTracker(t, back.entries);
  assert.deepEqual(again.tracker, t); assert.deepEqual([again.added, again.updated, again.kept], [0, 0, 2]);   // into the same tracker: no change
});
test("tracker: bringing back a backup never drops or downgrades an entry", () => {
  const old = C.upsertEntry([], E1, T0), backup = C.importTracker(C.exportTracker(old, T0), T0).entries;
  let now = C.upsertEntry(old, { ...old[0], status: "interview" }, T1); now = C.upsertEntry(now, { id: "manual:2", title: "Newer entry" }, T1);
  const m = C.mergeTracker(now, backup);
  assert.equal(m.tracker.length, 2); assert.equal(m.tracker.find(e => e.id === E1.url).status, "interview"); assert.equal(m.kept, 1);
  const m2 = C.mergeTracker(old, C.upsertEntry(old, { ...old[0], status: "offer" }, T1));              // the backup is newer: it wins
  assert.equal(m2.tracker[0].status, "offer"); assert.equal(m2.updated, 1);
});
test("tracker: a file that is not a backup is refused in plain words; a bad row is skipped, not trusted", () => {
  assert.throws(() => C.importTracker("not json", T0), /not a jobkit lite backup/);
  assert.throws(() => C.importTracker('{"entries":[]}', T0), /not a jobkit lite tracker backup/);
  assert.throws(() => C.importTracker(JSON.stringify({ file: C.TRACKER_FILE, version: 2, entries: [] }), T0), /newer/);
  const r = C.importTracker(JSON.stringify({ file: C.TRACKER_FILE, version: 1, entries: [E1, { title: "x", url: "http://insecure.example" }, null, E1, { ...E1, id: "other", notes: 5, extra: "<script>" }] }), T0);
  assert.equal(r.entries.length, 2); assert.equal(r.unreadable, 3); assert.equal(r.entries[1].notes, ""); assert.ok(!("extra" in r.entries[1]));
});
test("tracker: the spreadsheet file quotes commas and line breaks, and defuses formulas", () => {
  const csv = C.trackerCsv([C.cleanEntry(E1, T0), C.cleanEntry({ id: "m", title: "=HYPERLINK(1)", employer: "A, B" }, T0)]).split("\r\n");
  assert.equal(csv[0], "Title,Employer,Location,Status,Applied on,Notes,Link");
  assert.ok(csv.join("\n").includes('"Said ""call back"", then\nwait"'));
  assert.ok(csv.some(l => l.startsWith("'=HYPERLINK(1),\"A, B\",")));
});
test("auc", () => { assert.equal(C.auc([3, 2, 1, 0], [1, 1, 0, 0]), 1); assert.equal(C.auc([0, 1], [1, 0]), 0); assert.equal(C.auc([1, 1], [1, 0]), 0.5); });
