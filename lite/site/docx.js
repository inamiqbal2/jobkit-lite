// jobkit lite - the resume builder's rule and its Word-file writer. No screen code, no network: this file runs in
// the browser and in the tests (node --test lite/tests/).
//
// THE HONESTY GATE. A resume made here holds only lines that are, character for character, lines of the person's
// own resume as they confirmed it in step 1. Nothing is reworded, joined, trimmed or added. The gate is checked
// twice: on the lines before the file is made, and again on the text read back out of the finished file. If either
// check fails, no file is produced. There is no switch that turns the gate off.

export class GateError extends Error {
  constructor(message, failures) { super(message); this.name = "GateError"; this.failures = failures; }
}
/** Which of these lines are NOT, exactly, one of the person's own lines. Empty list = every line passes. */
export function gateFailures(lines, source) {
  const own = new Set(source);
  return lines.filter(l => typeof l !== "string" || !own.has(l));
}

// ---------- how a line looks on the page (looks only: the words are never touched) ----------
/** name: the first line. heading: a short line in capitals ("EXPERIENCE"). bullet: a long sentence-like line,
    when the person asked for bullet points. plain: everything else. */
export function layout(lines, bullets = true) {
  return lines.map((t, k) => {
    if (k === 0) return "name";
    if (t.length <= 40 && /[A-Z]/.test(t) && t === t.toUpperCase()) return "heading";
    if (bullets && t.split(" ").length >= 10 && !t.includes(" | ")) return "bullet";
    return "plain";
  });
}

// ---------- the Word file (.docx = a zip of a few XML files) ----------
const xmlEsc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const xmlUnesc = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const PPR = {
  name: '<w:pPr><w:jc w:val="center"/><w:spacing w:after="60"/></w:pPr>',
  heading: '<w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="808080"/></w:pBdr><w:spacing w:before="200" w:after="80"/></w:pPr>',
  bullet: '<w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/></w:pPr>',
  plain: '<w:pPr><w:spacing w:after="40"/></w:pPr>',
};
const RPR = { name: '<w:rPr><w:b/><w:sz w:val="32"/></w:rPr>', heading: '<w:rPr><w:b/><w:sz w:val="22"/></w:rPr>', bullet: "", plain: "" };
export function documentXml(lines, kinds) {
  const body = lines.map((t, k) => `<w:p>${PPR[kinds[k]]}<w:r>${RPR[kinds[k]]}<w:t xml:space="preserve">${xmlEsc(t)}</w:t></w:r></w:p>`).join("");
  return `${HEAD}<w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1008" w:right="1080" w:bottom="1008" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}
/** The text of every paragraph of a document.xml, in order. Used to read the finished file back for the second gate check. */
export function paragraphsOf(xml) {
  return (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).map(p => xmlUnesc((p.match(/<w:t[^>]*>[^<]*<\/w:t>/g) || []).map(t => t.replace(/<[^>]+>/g, "")).join("")));
}
const PARTS = {
  "[Content_Types].xml": `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`,
  "_rels/.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
  "word/_rels/document.xml.rels": `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>`,
  "word/styles.xml": `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="252" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`,
  "word/numbering.xml": `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="240"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
};

// ---------- a plain zip (files stored without compression, so the file can be read back simply) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export function zipStored(files) {
  const enc = new TextEncoder(), chunks = [], central = []; let off = 0;
  const rec = (sig, n, fill) => { const b = new Uint8Array(n), v = new DataView(b.buffer); v.setUint32(0, sig, true); fill(v); return b; };
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const common = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 4, 0, true); v.setUint16(o + 6, 0, true); v.setUint16(o + 8, 0x21, true);
      v.setUint32(o + 10, crc, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, name.length, true); v.setUint16(o + 24, 0, true); };
    chunks.push(rec(0x04034b50, 30, v => common(v, 4)), name, data);
    central.push(rec(0x02014b50, 46, v => { v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, off, true); }), name);
    off += 30 + name.length + data.length;
  }
  const csize = central.reduce((a, b) => a + b.length, 0);
  const end = rec(0x06054b50, 22, v => { v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, csize, true); v.setUint32(16, off, true); });
  const out = new Uint8Array(off + csize + 22); let p = 0;
  for (const c of [...chunks, ...central, end]) { out.set(c, p); p += c.length; }
  return out;
}
/** One file out of a zip made by zipStored (checks its checksum). */
export function readStored(zip, want) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength), dec = new TextDecoder(); let p = 0;
  while (p + 30 <= zip.length && v.getUint32(p, true) === 0x04034b50) {
    const size = v.getUint32(p + 18, true), nlen = v.getUint16(p + 26, true), xlen = v.getUint16(p + 28, true);
    const name = dec.decode(zip.subarray(p + 30, p + 30 + nlen)), data = zip.subarray(p + 30 + nlen + xlen, p + 30 + nlen + xlen + size);
    if (name === want) { if (crc32(data) !== v.getUint32(p + 14, true)) throw new Error("The file is damaged."); return data; }
    p += 30 + nlen + xlen + size;
  }
  throw new Error("Not found in the file: " + want);
}

/** Make the resume file. `lines` = the lines the person ticked, in order. `source` = their own resume lines.
    Returns the bytes of a .docx. Throws GateError, and makes no file, when any line is not exactly one of theirs. */
export function buildResume(lines, source, opts = {}) {
  if (!Array.isArray(lines) || !lines.length) throw new GateError("No lines are ticked. A resume needs at least one line.", []);
  const bad = gateFailures(lines, source);
  if (bad.length) throw new GateError(`${bad.length} line${bad.length > 1 ? "s are" : " is"} not in your resume, word for word. No file was made.`, bad);
  const odd = lines.filter(l => /[\u0000-\u001f\ufffe\uffff]/.test(l) || /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(l));
  if (odd.length) throw new GateError("A line holds a character that a Word file cannot store. It cannot be fixed here without changing your line, so no file was made. Remove the character in step 1.", odd);
  const enc = new TextEncoder(), doc = documentXml(lines, layout(lines, opts.bullets !== false));
  const zip = zipStored([...["[Content_Types].xml", "_rels/.rels"].map(n => ({ name: n, data: enc.encode(PARTS[n]) })), { name: "word/document.xml", data: enc.encode(doc) },
    ...["word/_rels/document.xml.rels", "word/styles.xml", "word/numbering.xml"].map(n => ({ name: n, data: enc.encode(PARTS[n]) }))]);
  // second check: read the finished file back and compare what it really says
  const back = paragraphsOf(new TextDecoder().decode(readStored(zip, "word/document.xml")));
  const bad2 = gateFailures(back, source);
  if (back.length !== lines.length || back.some((t, k) => t !== lines[k]) || bad2.length)
    throw new GateError("The finished file did not read back as exactly your lines. No file was made.", bad2.length ? bad2 : lines.filter((t, k) => back[k] !== t));
  return zip;
}
/** A safe file name from the posting. */
export function resumeFileName(employer, title) {
  const part = s => (s || "").replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").slice(0, 6).join("_");
  return ["Resume", part(employer), part(title)].filter(Boolean).join("_").slice(0, 100) + ".docx";
}
