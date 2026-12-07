#!/usr/bin/env python3
"""jobkit lite - offline tests of the daily index job (no network, no model). Run: python lite/tests/test_indexer.py"""
import os, sys, json, tempfile, unittest
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "indexer"))
import boards as B, embed as E, terms as T, facts as F, build_index as BI

class FakeEmbedder:
    """Deterministic stand-in for the model: counts how many texts it was asked to embed."""
    def __init__(self): self.calls = 0
    def embed(self, texts, progress=None):
        self.calls += len(texts)
        v = np.array([[(hash((t, j)) % 1000) / 1000.0 - 0.5 for j in range(E.DIM)] for t in texts], dtype=np.float32)
        return v / np.linalg.norm(v, axis=1, keepdims=True)

def fake_fetch(rows_by_board):
    return lambda boards: ([rows_by_board.get(i) for i in range(len(boards))], [dict(kind=b[0], slug=b[1], error="x") for i, b in enumerate(boards) if rows_by_board.get(i) is None])

def post(n, text="Titrate vasoactive drips and run CRRT circuits."):
    return dict(title=f"Nurse {n}", loc="Denver, CO", url=f"https://example.com/jobs/{n}", posted="2026-12-01", text=text)

class Tests(unittest.TestCase):
    def test_strip(self):
        self.assertEqual(B.strip("<p>Run&nbsp;&amp; test</p>\n<ul><li>a</li></ul>"), "Run & test a")
        self.assertEqual(B.strip("&lt;p&gt;double-escaped&lt;/p&gt;"), "double-escaped")
    def test_boards_are_the_five_readable_kinds(self):
        bs = B.load_boards()
        self.assertGreater(len(bs), 200)
        self.assertTrue(all(k in B.FETCH and packs for k, s, packs in bs))
        self.assertEqual(len({(k, s) for k, s, _ in bs}), len(bs))
    def test_chunks(self):
        self.assertEqual(E.chunk_ids([]), [[E.CLS, E.SEP]])
        c = E.chunk_ids(list(range(1000, 3600)))
        self.assertEqual(len(c), E.MAX_CHUNKS); self.assertTrue(all(len(x) <= 512 and x[0] == E.CLS and x[-1] == E.SEP for x in c))
    def test_int8_keeps_cosine(self):
        rng = np.random.default_rng(0); v = rng.normal(size=(50, E.DIM)); v /= np.linalg.norm(v, axis=1, keepdims=True)
        q = E.pack_int8(v).astype(np.float32) / 127
        self.assertLess(np.abs(v @ v[0] - q @ q[0]).max(), 0.02)
    def test_terms(self):
        docs = ["Run CRRT circuits and titrate vasoactive drips. CRRT competency required."] * 3 + ["Write Python and SQL for load-flow studies in PSS/E."] * 3 + ["General duties."] * 20
        t = T.top_terms(docs, k=5)
        self.assertIn("crrt", t[0]); self.assertIn("pss/e", t[3]); self.assertNotIn("required", t[0])
    def test_vocab_keeps_common_skills_and_round_trips(self):
        docs = ["Write Python and SQL for load flow studies."] * 6 + ["Python scripting and machine learning."] * 30 + ["General duties only."] * 64
        vocab, ids, df = T.build_vocab(docs)
        self.assertIn("python", vocab); self.assertIn("sql", vocab); self.assertIn("machine learning", vocab)
        self.assertNotIn("load flow", vocab)                                # a phrase needs 30 postings
        self.assertNotIn("duties", vocab)                                   # in more than 40% of postings
        self.assertEqual(df[vocab.index("python")], 36)
        self.assertIn(vocab.index("sql"), ids[0]); self.assertNotIn(vocab.index("sql"), ids[10])
        self.assertEqual(T.unpack_ids(T.pack_ids(ids)), ids)
        big = [[0, 127, 128, 70000], [], [5]]
        self.assertEqual(T.unpack_ids(T.pack_ids(big)), big)
    def test_facts(self):
        self.assertEqual(F.years("Requires 5+ years of experience in power systems and 2 years of experience leading."), (2, 5))
        self.assertEqual(F.years("3-5 years of relevant experience."), (3, 3))
        self.assertEqual(F.years("Founded 20 years ago. Over 400 employees. Open to adults 18 years or older."), (0, 0))
        self.assertEqual(F.degree("PhD in physics required. Postdoc a plus."), (3, False))
        self.assertEqual(F.degree("BS, MS or PhD in engineering."), (1, False))
        self.assertEqual(F.degree("Bachelor's degree or equivalent experience. Master's preferred."), (1, True))
        self.assertEqual(F.degree("PhD preferred."), (0, False))
        self.assertEqual(F.degree("PhD in chemistry. Skilled in MS Office."), (3, False))
        self.assertEqual(F.degree("Maintain the master schedule."), (0, False))
        lo, hi, lv, fl = F.facts("Must be a U.S. citizen with an active Secret clearance. We are unable to sponsor visas.")
        self.assertEqual(fl & 7, F.F_CLEAR | F.F_CITIZEN | F.F_NOSPON)
        self.assertEqual(F.facts("We sponsor visas for this role.")[3], 0)
        self.assertEqual(F.facts(""), (0, 0, 0, 0))
    def test_index_has_no_posting_text_and_reuses_vectors(self):
        with tempfile.TemporaryDirectory() as d:
            n = len(B.load_boards()); secret = "UNIQUESECRETPHRASE in the body"
            rows = {i: [post(i, secret if i == 0 else f"Body {i} about welding and metallurgy.")] for i in range(n)}
            em = FakeEmbedder()
            self.assertEqual(BI.build(d, fetch=fake_fetch(rows), embedder=em, log=lambda *_: None), 0)
            self.assertEqual(em.calls, n)
            for f in ("manifest.json", "postings.json", "state.json", "vocab.json"):
                with open(os.path.join(d, f), encoding="utf-8") as fh: self.assertNotIn("uniquesecretphrase", fh.read().lower())
            with open(os.path.join(d, "words.bin"), "rb") as fh: words = T.unpack_ids(fh.read())
            with open(os.path.join(d, "postings.json"), encoding="utf-8") as fh: pj = json.load(fh)
            self.assertEqual(len(words), pj["n"]); self.assertNotIn("terms", pj)
            self.assertTrue(all(len(pj[k]) == pj["n"] for k in ("ymin", "ymax", "deg", "flags")))
            self.assertEqual(os.path.getsize(os.path.join(d, "vectors.bin")), pj["n"] * E.DIM)
            self.assertTrue(all(u.startswith("https://") for u in pj["url"]))
            # second run: one posting changed, one new -> exactly two embedded
            rows[1] = [post(1, "Changed body."), post("new", "A brand new posting.")]
            before = np.fromfile(os.path.join(d, "vectors.bin"), dtype=np.int8).reshape(-1, E.DIM)[0].copy()
            em2 = FakeEmbedder()
            self.assertEqual(BI.build(d, fetch=fake_fetch(rows), embedder=em2, log=lambda *_: None), 0)
            self.assertEqual(em2.calls, 2)
            self.assertTrue((np.fromfile(os.path.join(d, "vectors.bin"), dtype=np.int8).reshape(-1, E.DIM)[0] == before).all())
    def test_broken_run_writes_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            n = len(B.load_boards()); rows = {i: [post(i)] for i in range(n)}
            BI.build(d, fetch=fake_fetch(rows), embedder=FakeEmbedder(), log=lambda *_: None)
            stamp = open(os.path.join(d, "manifest.json"), encoding="utf-8").read()
            self.assertEqual(BI.build(d, fetch=fake_fetch({0: [post(0)]}), embedder=FakeEmbedder(), log=lambda *_: None), 2)   # almost every board silent
            self.assertEqual(open(os.path.join(d, "manifest.json"), encoding="utf-8").read(), stamp)

if __name__ == "__main__":
    unittest.main(verbosity=1)
