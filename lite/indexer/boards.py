#!/usr/bin/env python3
"""jobkit lite - read the employer boards (daily index job).
v1 reads only the boards whose public API returns every open posting with its full text:
Greenhouse, Lever, Ashby, Workable, SmartRecruiters. The board list is the same pack files full jobkit uses
(system/engine/registries/packs/*.json, the "boards" lists). Workday, the hard ATS sites and the keyword feeds are
NOT read here (they are searched by a user's own terms in full jobkit; a shared index has no user).
Official employer board links only. Standard library only."""
import json, glob, os, re, html, time, datetime, threading, urllib.request, urllib.parse, concurrent.futures as cf

HERE = os.path.dirname(os.path.abspath(__file__))
PACKS = os.path.join(HERE, "..", "..", "system", "engine", "registries", "packs")
UA = {"User-Agent": "Mozilla/5.0 (compatible; jobkit-lite-index)"}
HOST_LIMIT = 6            # at most this many requests in flight per host (same rule as the engine's corpus.py)
SR_MAX = 1000             # SmartRecruiters: stop paging one company after this many postings
_SEM = {}; _LOCK = threading.Lock()

def _sem(u):
    h = urllib.parse.urlsplit(u).netloc.lower()
    with _LOCK:
        if h not in _SEM: _SEM[h] = threading.BoundedSemaphore(HOST_LIMIT)
        return _SEM[h]

def get_json(u):
    if not u.startswith("https://"): raise ValueError("https only")
    with _sem(u):
        return json.load(urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30))

def strip(h):
    """HTML -> plain text, whitespace collapsed."""
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", html.unescape(h or "")))).strip()

def _day(ms):
    return datetime.date.fromtimestamp(ms / 1000).isoformat() if ms else ""

def _q(s): return urllib.parse.quote(s, safe="")

def gh(s):
    d = get_json(f"https://boards-api.greenhouse.io/v1/boards/{_q(s)}/jobs?content=true")
    return [dict(title=j.get("title", ""), loc=(j.get("location") or {}).get("name", ""), url=j.get("absolute_url", ""),
                 posted=(j.get("first_published") or "")[:10], text=strip(j.get("content", ""))) for j in d.get("jobs", [])]

def lever(s):
    d = get_json(f"https://api.lever.co/v0/postings/{_q(s)}?mode=json")
    return [dict(title=j.get("text", ""), loc=(j.get("categories") or {}).get("location", ""), url=j.get("hostedUrl", ""),
                 posted=_day(j.get("createdAt")),
                 text=(strip(j.get("description", "")) + " " + " ".join(strip(l.get("text", "")) + " " + strip(l.get("content", "")) for l in j.get("lists", []))
                       + " " + strip(j.get("additional", ""))).strip()) for j in d]

def ashby(s):
    d = get_json(f"https://api.ashbyhq.com/posting-api/job-board/{_q(s)}")
    return [dict(title=j.get("title", ""), loc=j.get("location", ""), url=j.get("jobUrl", ""),
                 posted=(j.get("publishedAt") or "")[:10], text=strip(j.get("descriptionHtml", ""))) for j in d.get("jobs", [])]

def workable(s):
    d = get_json(f"https://apply.workable.com/api/v1/widget/accounts/{_q(s)}")
    return [dict(title=j.get("title", ""), loc=", ".join(x for x in (j.get("city"), j.get("country")) if x), url=j.get("url", ""),
                 posted=(j.get("published_on") or j.get("created_at") or "")[:10],
                 text=(strip(j.get("description", "")) + " " + strip(j.get("requirements", ""))).strip()) for j in d.get("jobs", [])]

def smartrecruiters(s):
    posts = []; off = 0
    while off < SR_MAX:
        d = get_json(f"https://api.smartrecruiters.com/v1/companies/{_q(s)}/postings?limit=100&offset={off}")
        page = d.get("content", []); posts += page; off += 100
        if len(page) < 100 or off >= (d.get("totalFound") or 0): break
    def detail(p):
        try:
            x = get_json(f"https://api.smartrecruiters.com/v1/companies/{_q(s)}/postings/{_q(str(p['id']))}")
            sec = (x.get("jobAd") or {}).get("sections") or {}
            return p, " ".join(strip(str(v.get("text", ""))) for v in sec.values() if isinstance(v, dict))
        except Exception:
            return p, None                       # a posting without text is left out, never indexed as a thin posting
    out = []
    with cf.ThreadPoolExecutor(HOST_LIMIT) as ex:
        for p, t in ex.map(detail, posts):
            if t is None: continue
            loc = p.get("location") or {}
            out.append(dict(title=p.get("name", ""), loc=", ".join(x for x in (loc.get("city"), (loc.get("country") or "").upper()) if x),
                            url=f"https://jobs.smartrecruiters.com/{_q(s)}/{_q(str(p['id']))}", posted=(p.get("releasedDate") or "")[:10], text=t))
    return out

FETCH = {"gh": gh, "lever": lever, "ashby": ashby, "workable": workable, "smartrecruiters": smartrecruiters}

def load_boards(packs_dir=PACKS):
    """[(kind, slug, [pack names])] for every board of a kind this job can read, in a stable order."""
    seen = {}
    for p in sorted(glob.glob(os.path.join(packs_dir, "*.json"))):
        d = json.load(open(p, encoding="utf-8"))
        for b in d.get("boards", []):
            if isinstance(b, list) and len(b) >= 2 and b[0] in FETCH:
                seen.setdefault((b[0], b[1]), []).append(d.get("pack") or os.path.basename(p)[:-5])
    return [(k, s, packs) for (k, s), packs in sorted(seen.items())]

def read_all(boards, workers=20, log=print):
    """Read every board. Returns (results, failures): results[i] = list of postings for boards[i] or None."""
    def one(b):
        t0 = time.time()
        try:
            rows = [r for r in FETCH[b[0]](b[1]) if r.get("url", "").startswith("https://") and r.get("title")]
            return rows, None, time.time() - t0
        except Exception as e:
            return None, f"{type(e).__name__}: {e}"[:160], time.time() - t0
    results = []; failures = []
    with cf.ThreadPoolExecutor(workers) as ex:
        for b, (rows, err, dt) in zip(boards, ex.map(one, boards)):
            results.append(rows)
            if err: failures.append(dict(kind=b[0], slug=b[1], error=err)); log(f"  board did not answer: {b[0]}:{b[1]} ({err})")
    return results, failures
