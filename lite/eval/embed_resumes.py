#!/usr/bin/env python3
"""jobkit lite - measurement helper: the vectors of the example users' resume lines, made with the same model file
the page uses. Reads the three FABRICATED example resumes (Word files) and writes lite/out/eval/<name>.lines.json.

    lite/.venv/bin/python lite/eval/embed_resumes.py --docs <folder with the example .docx files>"""
import argparse, html, json, os, re, sys, zipfile
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "indexer"))
import embed as E

def paragraphs(path):
    x = zipfile.ZipFile(path).read("word/document.xml").decode("utf-8")
    out = [html.unescape("".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", p))).strip() for p in re.findall(r"<w:p[ >].*?</w:p>", x, flags=re.S)]
    return [p for p in out if p]

def resume_chunks(lines, max_chars=1200):
    """The same rule as resumeChunks() in site/core.js."""
    out = []; cur = ""
    for l in lines:
        if cur and len(cur) + len(l) + 1 > max_chars: out.append(cur); cur = ""
        cur += (" " if cur else "") + l[:max_chars]
    if cur: out.append(cur)
    return out

if __name__ == "__main__":
    ap = argparse.ArgumentParser(); ap.add_argument("--docs", required=True); a = ap.parse_args()
    with open(os.path.join(HERE, "personas.json"), encoding="utf-8") as f: P = json.load(f)
    em = E.Embedder(os.path.join(HERE, "..", ".model_cache")); out = os.path.join(HERE, "..", "out", "eval"); os.makedirs(out, exist_ok=True)
    for name, p in P.items():
        if name.startswith("_"): continue
        lines = paragraphs(os.path.join(a.docs, p["resume"]))
        v = em.embed(lines); w = em.embed(resume_chunks(lines))
        with open(os.path.join(out, name + ".lines.json"), "w", encoding="utf-8") as f:
            json.dump(dict(lines=lines, vecs=[[round(float(x), 5) for x in r] for r in v], whole=[[round(float(x), 5) for x in r] for r in w]), f)
        print(name, len(lines), "lines")
