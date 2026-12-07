#!/usr/bin/env python3
"""jobkit lite - open the page on this computer (development only).

    python3 lite/dev_server.py [--index lite/out/index] [--port 8766] [--docs FOLDER]

Serves lite/site/ and, under /index/, a locally built index (which is never committed). It listens on this
computer only (127.0.0.1) and sends files gzipped, the way a static host would. --docs serves one more folder
under /dev-docs/ (test resumes, for trying the file reader). Standard library only."""
import argparse, gzip, http.server, os, mimetypes
HERE = os.path.dirname(os.path.abspath(__file__))
SERVED = ("manifest.json", "postings.json", "vectors.bin", "vocab.json", "words.bin")      # never state.json

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--index", default=os.path.join(HERE, "out", "index")); ap.add_argument("--port", type=int, default=8766); ap.add_argument("--docs", default="")
    a = ap.parse_args(); site = os.path.join(HERE, "site"); cache = {}
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            path = self.path.split("?")[0].lstrip("/") or "index.html"
            if path.startswith("index/"): f = os.path.join(a.index, os.path.basename(path)) if os.path.basename(path) in SERVED else None
            elif path.startswith("dev-docs/"): f = os.path.join(a.docs, os.path.basename(path)) if a.docs else None
            else: f = os.path.join(site, os.path.basename(path)) if "/" not in path else None
            if not f or not os.path.isfile(f): self.send_error(404); return
            key = (f, os.path.getmtime(f))
            if key not in cache:
                with open(f, "rb") as fh: cache[key] = gzip.compress(fh.read(), 5)
            body = cache[key]
            self.send_response(200); self.send_header("Content-Type", mimetypes.guess_type(f)[0] or "application/octet-stream")
            self.send_header("Content-Encoding", "gzip"); self.send_header("Content-Length", str(len(body))); self.send_header("Cache-Control", "no-cache")
            self.end_headers(); self.wfile.write(body)
        def log_message(self, *args): pass
    print(f"jobkit lite: http://127.0.0.1:{a.port}/  (index: {a.index})")
    http.server.ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()

if __name__ == "__main__":
    main()
