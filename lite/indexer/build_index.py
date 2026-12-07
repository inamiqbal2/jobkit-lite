#!/usr/bin/env python3
"""jobkit lite - build the shared daily index.

    python lite/indexer/build_index.py [--out lite/out/index] [--prev DIR] [--limit-boards N]

Reads every board (boards.py), makes one vector per posting (embed.py), its word set (terms.py) and its
eligibility facts (facts.py), and writes six files into --out:
    manifest.json   when it was built, with what model, how many postings per board, which boards did not answer
    postings.json   title, location, official link, date, board, eligibility facts (facts.py) - NO posting text
    vectors.bin     one 384-number int8 vector per posting, same order as postings.json
    vocab.json      the shared word list (terms.py) and in how many postings each entry occurs
    words.bin       per posting, which entries of the word list occur in it (a set: no order, no counts)
    state.json      one fingerprint per posting (used only by the next run, never by the page)
Posting text is read, used, and dropped: it is never written to the index.

Only NEW or CHANGED postings are embedded: a posting whose fingerprint is in the previous index (--prev, default
= --out) keeps its old vector. Files are written to a temporary name and swapped in, so a failed run leaves the
previous index untouched. A run that looks broken (most boards silent, or the posting count collapsed) stops with
exit code 2 and changes nothing."""
import argparse, json, os, sys, time, hashlib, datetime
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import boards as B, embed as E, terms as T, facts as F

SCHEMA = 2
VECTOR_SCHEMAS = (1, 2)     # the vectors did not change between these, so an older index can still lend its vectors
HERE = os.path.dirname(os.path.abspath(__file__))

def fingerprint(p):
    return hashlib.sha1((p["url"] + "\n" + p["title"] + "\n" + p["text"]).encode("utf-8")).hexdigest()[:20]

def load_prev(d):
    """fingerprint -> int8 vector from a previous index (empty when there is none or it does not fit this schema/model)."""
    try:
        with open(os.path.join(d, "manifest.json"), encoding="utf-8") as f: man = json.load(f)
        if man.get("schema") not in VECTOR_SCHEMAS or man.get("model", {}).get("file") != "model_quantized.onnx" \
           or man.get("model", {}).get("windows") != [E.WINDOW, E.MAX_CHUNKS]: return {}, 0
        with open(os.path.join(d, "state.json"), encoding="utf-8") as f: keys = json.load(f)["fingerprints"]
        vec = np.fromfile(os.path.join(d, "vectors.bin"), dtype=np.int8).reshape(-1, E.DIM)
        if len(keys) != len(vec): return {}, 0
        return {k: vec[i] for i, k in enumerate(keys)}, man.get("postings", 0)
    except Exception:
        return {}, 0

def write_swap(path, data):
    tmp = path + ".tmp"
    with open(tmp, "wb") as f: f.write(data)
    os.replace(tmp, path)

def build(out, prev=None, limit_boards=0, cache=None, log=print, fetch=None, embedder=None):
    t_start = time.time()
    boards = B.load_boards()
    if limit_boards: boards = boards[:limit_boards]
    log(f"reading {len(boards)} boards ...")
    t0 = time.time(); results, failures = (fetch or B.read_all)(boards); t_read = time.time() - t0

    posts = []; seen = set(); per_board = []
    for bi, (b, rows) in enumerate(zip(boards, results)):
        n = 0
        for r in rows or []:
            if r["url"] in seen: continue
            seen.add(r["url"]); r["b"] = bi; posts.append(r); n += 1
        per_board.append(dict(kind=b[0], slug=b[1], packs=b[2], postings=n, answered=rows is not None))
    posts.sort(key=lambda p: (p["b"], p["url"]))
    answered = sum(1 for r in results if r is not None)
    log(f"read {len(posts)} postings from {answered} of {len(boards)} boards in {t_read:.0f} s")

    old, old_n = load_prev(prev or out)
    if not boards or answered < len(boards) * 0.5 or (old_n and not limit_boards and len(posts) < old_n * 0.5):
        log(f"STOP: this run looks broken ({answered}/{len(boards)} boards answered, {len(posts)} postings, previous index {old_n}). Nothing was written.")
        return 2

    keys = [fingerprint(p) for p in posts]
    vec = np.zeros((len(posts), E.DIM), dtype=np.int8)
    todo = [i for i, k in enumerate(keys) if k not in old]
    for i, k in enumerate(keys):
        if k in old: vec[i] = old[k]
    t0 = time.time()
    if todo:
        log(f"embedding {len(todo)} new or changed postings ({len(posts) - len(todo)} reused) ...")
        em = embedder or E.Embedder(cache or os.path.join(HERE, "..", ".model_cache"))
        v = em.embed([posts[i]["title"] + ". " + posts[i]["text"] for i in todo],
                     progress=lambda a, n: log(f"  {a}/{n} windows, {time.time() - t0:.0f} s"))
        vec[todo] = E.pack_int8(v)
    t_embed = time.time() - t0

    t0 = time.time()
    full = [p["title"] + ". " + p["text"] for p in posts]
    vocab, word_ids, vocab_df = T.build_vocab(full)
    fx = [F.facts(t) for t in full]
    t_terms = time.time() - t0
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
    manifest = dict(schema=SCHEMA, built_at=now, postings=len(posts), boards_total=len(boards), boards_answered=answered,
                    model=dict(repo=E.MODEL_REPO, file="model_quantized.onnx", dim=E.DIM, pooling="cls", normalized=True,
                               windows=[E.WINDOW, E.MAX_CHUNKS], vector_dtype="int8", vector_scale=127),
                    embedded_this_run=len(todo), reused=len(posts) - len(todo),
                    seconds=dict(read=round(t_read, 1), embed=round(t_embed, 1), terms=round(t_terms, 1), total=round(time.time() - t_start, 1)),
                    boards=per_board, failures=failures, vocab=len(vocab),
                    note="Official employer board links only. Posting text is not stored in this index.")
    postings = dict(schema=SCHEMA, n=len(posts), b=[p["b"] for p in posts], title=[p["title"] for p in posts],
                    loc=[p["loc"] or "" for p in posts], url=[p["url"] for p in posts], posted=[p["posted"] or "" for p in posts],
                    ymin=[f[0] for f in fx], ymax=[f[1] for f in fx], deg=[f[2] for f in fx], flags=[f[3] for f in fx])
    os.makedirs(out, exist_ok=True)
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    write_swap(os.path.join(out, "vectors.bin"), vec.tobytes())
    write_swap(os.path.join(out, "postings.json"), dump(postings))
    write_swap(os.path.join(out, "vocab.json"), dump(dict(schema=SCHEMA, terms=vocab, df=vocab_df)))
    write_swap(os.path.join(out, "words.bin"), T.pack_ids(word_ids))
    write_swap(os.path.join(out, "state.json"), dump(dict(schema=SCHEMA, fingerprints=keys)))
    write_swap(os.path.join(out, "manifest.json"), json.dumps(manifest, ensure_ascii=False, indent=1).encode("utf-8"))   # last: marks a complete index
    log(f"index written: {len(posts)} postings, {len(todo)} embedded in {t_embed:.0f} s, total {time.time() - t_start:.0f} s -> {out}")
    return 0

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Build the jobkit lite daily index.")
    ap.add_argument("--out", default=os.path.join(HERE, "..", "out", "index"))
    ap.add_argument("--prev", default=None, help="previous index to reuse vectors from (default: --out)")
    ap.add_argument("--limit-boards", type=int, default=0, help="read only the first N boards (for a quick try)")
    ap.add_argument("--model-cache", default=None)
    a = ap.parse_args()
    sys.exit(build(a.out, a.prev, a.limit_boards, a.model_cache))
