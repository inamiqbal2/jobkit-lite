#!/usr/bin/env python3
"""jobkit lite - the words of each posting.
The index does not carry posting text. So that the page can still say WHY a posting matched ("mentions: Python,
load flow"), the daily job keeps, per posting, WHICH words and two-word phrases from one shared word list occur in
it: a set, with no order and no counts, from which the text cannot be rebuilt. Standard library only.

(Stage 1 kept only each posting's 30 most distinctive words. Measured in Stage 2: that list held "python" for 0 of
1,338 postings that mention it, because a common skill is never distinctive. top_terms() is kept for reference.)"""
import re, math, collections

TOKEN = re.compile(r"[a-z0-9][a-z0-9+#]*(?:[./&-][a-z0-9+#]+)*")
STOP = set("""a an and are as at be been being but by can could did do does for from had has have he her his i if in into is it
its may more most must no nor not of on or our out over own she should so some such than that the their them then there these
they this those through to too under up us was we were what when where which while who will with would you your about above
across after again all also any because before between both during each few how other same very via per etc within without
including include includes work working job role team teams company ability strong experience years year required
requirements preferred responsibilities qualifications skills new well able using use used based position candidate
candidates opportunity opportunities employees employee benefits equal employer applicants apply application status please
join looking help make provide support ensure related one two three""".split())

def tokens(text):
    w = [t.strip(".-/&") for t in TOKEN.findall((text or "").lower())]
    return [t for t in w if t]

def doc_terms(text):
    """Counter of the words and adjacent two-word phrases of one posting (stop words never start or end a term)."""
    w = tokens(text); c = collections.Counter()
    for i, t in enumerate(w):
        if t in STOP or (len(t) < 2 and not t.isdigit()) or t.isdigit(): continue
        c[t] += 1
        if i + 1 < len(w):
            u = w[i + 1]
            if u not in STOP and not u.isdigit() and len(u) > 1: c[t + " " + u] += 1
    return c

def top_terms(texts, k=30, min_df=3, max_df_share=0.25):
    """For each text: its k most distinctive terms. A term must appear in at least min_df postings (so a typo or
    a requisition number is never a 'skill') and in at most max_df_share of them (so boilerplate is dropped)."""
    counts = [doc_terms(t) for t in texts]
    df = collections.Counter()
    for c in counts: df.update(c.keys())
    n = max(len(texts), 1); hi = max(min_df, int(n * max_df_share))
    out = []
    for c in counts:
        scored = [((1 + math.log(f)) * math.log(n / df[t]), t) for t, f in c.items() if min_df <= df[t] <= hi]
        scored.sort(key=lambda x: (-x[0], x[1]))
        out.append([t for _, t in scored[:k]])
    return out

def build_vocab(texts, min_df=5, min_df_phrase=30, max_df_share=0.40):
    """The shared word list and, per posting, the sorted ids of the list entries it contains.
    A word must occur in min_df postings (a typo or a requisition number is not a skill), a two-word phrase in
    min_df_phrase, and neither in more than max_df_share of all postings (boilerplate)."""
    sets = [set(doc_terms(t)) for t in texts]
    df = collections.Counter()
    for s in sets: df.update(s)
    hi = max(min_df, int(len(texts) * max_df_share))
    vocab = sorted(t for t, c in df.items() if (min_df_phrase if " " in t else min_df) <= c <= hi)
    idx = {t: i for i, t in enumerate(vocab)}
    return vocab, [sorted(idx[t] for t in s if t in idx) for s in sets], [df[t] for t in vocab]

def pack_ids(id_lists):
    """[[sorted ids]] -> bytes. Per posting: how many, then each id as its gap from the one before, all as varints."""
    out = bytearray()
    def put(x):
        while x >= 128: out.append((x & 127) | 128); x >>= 7
        out.append(x)
    for ids in id_lists:
        put(len(ids)); p = 0
        for i in ids: put(i - p); p = i
    return bytes(out)

def unpack_ids(data):
    out = []; pos = 0
    def get():
        nonlocal pos
        x = 0; sh = 0
        while True:
            b = data[pos]; pos += 1; x |= (b & 127) << sh; sh += 7
            if b < 128: return x
    while pos < len(data):
        n = get(); ids = []; p = 0
        for _ in range(n): p += get(); ids.append(p)
        out.append(ids)
    return out
