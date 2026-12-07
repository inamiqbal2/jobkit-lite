// jobkit lite - tests of the resume builder's honesty gate and Word-file writer (site/docx.js). Run: node --test lite/tests/
import test from "node:test"; import assert from "node:assert/strict";
import * as D from "../site/docx.js";

const SOURCE = ["Taylor Example", "EXPERIENCE", "Run annual load-flow, short-circuit and hosting-capacity studies for ~120 distribution feeders in PSS/E & CYME.",
  "Tools : PSS/E, CYME, OpenDSS <hands-on> “quoted” ünïcode", "B.S. in Electrical Engineering"];
const text = zip => D.paragraphsOf(new TextDecoder().decode(D.readStored(zip, "word/document.xml")));

test("THE GATE: a line that is not in the person's resume is refused, and no file is made", () => {
  const fabricated = "Led a team of 12 engineers and saved $4M.";
  assert.throws(() => D.buildResume([SOURCE[0], fabricated], SOURCE), e => e instanceof D.GateError && e.failures.length === 1 && e.failures[0] === fabricated);
});
test("THE GATE: close is not enough - a changed word, a trimmed ending, different capitals, two lines joined", () => {
  for (const line of ["Run annual load-flow, short-circuit and hosting-capacity studies for ~150 distribution feeders in PSS/E & CYME.",
    "Run annual load-flow, short-circuit and hosting-capacity studies", "experience", "B.S. in Electrical Engineering ", SOURCE[1] + " " + SOURCE[4], "", 7, null])
    assert.throws(() => D.buildResume([SOURCE[0], line], SOURCE), D.GateError, String(line));
});
test("THE GATE: nothing to write, or no source at all, is refused", () => {
  assert.throws(() => D.buildResume([], SOURCE), D.GateError);
  assert.throws(() => D.buildResume([SOURCE[0]], []), D.GateError);
  assert.throws(() => D.buildResume(undefined, SOURCE), D.GateError);
});
test("THE GATE: a character a Word file cannot store is refused, not quietly removed; awkward text survives exactly", () => {
  for (const odd of ["Wrote\u0001code", "Tab\there", "Half \ud83d emoji"]) assert.throws(() => D.buildResume([SOURCE[0], odd], [...SOURCE, odd]), /cannot store/);
  const fine = [...SOURCE, "Whole \ud83d\ude00 emoji"]; assert.deepEqual(text(D.buildResume(fine, fine)), fine);
  const src = [...SOURCE, "Has ]]> and &amp; and <w:t> in it"]; assert.deepEqual(text(D.buildResume(src, src)), src);     // awkward text survives exactly
});
test("the file holds exactly the ticked lines, in order, and nothing else", () => {
  const pick = [SOURCE[0], SOURCE[1], SOURCE[3], SOURCE[2]];
  const zip = D.buildResume(pick, SOURCE);
  assert.deepEqual(text(zip), pick);
  assert.deepEqual(text(D.buildResume(SOURCE, SOURCE, { bullets: false })), SOURCE);
  for (const part of ["[Content_Types].xml", "_rels/.rels", "word/styles.xml", "word/numbering.xml", "word/_rels/document.xml.rels"]) assert.ok(D.readStored(zip, part).length > 100);
  assert.throws(() => D.readStored(zip, "word/missing.xml"), /Not found/);
  const hurt = zip.slice(); hurt[hurt.indexOf(84, 600)] ^= 1; assert.throws(() => { D.readStored(hurt, "word/document.xml"); D.readStored(hurt, "word/styles.xml"); D.readStored(hurt, "[Content_Types].xml"); D.readStored(hurt, "word/numbering.xml"); D.readStored(hurt, "_rels/.rels"); D.readStored(hurt, "word/_rels/document.xml.rels"); }, /damaged/);
});
test("looks only: the layout never changes a word", () => {
  assert.deepEqual(D.layout(SOURCE), ["name", "heading", "bullet", "plain", "plain"]);
  assert.deepEqual(D.layout(SOURCE, false), ["name", "heading", "plain", "plain", "plain"]);
  assert.equal(D.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  assert.equal(D.resumeFileName("Example Utility, Inc.", "Power Systems Engineer II (Denver) / Remote"), "Resume_Example_Utility_Inc_Power_Systems_Engineer_II_Denver_Remote.docx");
  assert.equal(D.resumeFileName("", ""), "Resume.docx");
});
