#!/usr/bin/env python3
"""jobkit lite - turn posting text into vectors with a small open model (bge-small-en-v1.5, quantized ONNX).
The SAME model file is what the page loads in the browser for the user's resume lines, so both sides agree.
A posting is longer than the model's 512-token window, so the text is cut into up to MAX_CHUNKS windows and the
window vectors are averaged: the vector covers the whole posting, not just its opening paragraphs."""
import os, urllib.request
import numpy as np

MODEL_REPO = "Xenova/bge-small-en-v1.5"
MODEL_REV = "ea104dacec62c0de699686887e3f920caeb4f3e3"      # the exact copy of the model; the page (site/app.js) reads the same one
MODEL_FILES = {"tokenizer.json": "tokenizer.json", "model_quantized.onnx": "onnx/model_quantized.onnx"}
DIM = 384; WINDOW = 510; MAX_CHUNKS = 4; CLS = 101; SEP = 102

def fetch_model(cache_dir):
    os.makedirs(cache_dir, exist_ok=True)
    for name, path in MODEL_FILES.items():
        dst = os.path.join(cache_dir, name)
        if not os.path.exists(dst) or os.path.getsize(dst) == 0:
            tmp = dst + ".part"
            urllib.request.urlretrieve(f"https://huggingface.co/{MODEL_REPO}/resolve/{MODEL_REV}/{path}", tmp)
            os.replace(tmp, dst)
    return cache_dir

def chunk_ids(ids, window=WINDOW, max_chunks=MAX_CHUNKS):
    """Token ids (no special tokens) -> list of windows, each wrapped in [CLS] ... [SEP]. Never empty."""
    parts = [ids[i:i + window] for i in range(0, max(len(ids), 1), window)][:max_chunks]
    return [[CLS] + p + [SEP] for p in parts]

def pack_int8(v):
    """Unit vectors (float) -> int8 (x127). 4x smaller; cosine order is preserved to ~2 decimal places."""
    return np.clip(np.rint(np.asarray(v, dtype=np.float32) * 127.0), -127, 127).astype(np.int8)

class Embedder:
    def __init__(self, cache_dir, threads=0):
        import onnxruntime as ort
        from tokenizers import Tokenizer
        fetch_model(cache_dir)
        self.tok = Tokenizer.from_file(os.path.join(cache_dir, "tokenizer.json"))
        self.tok.no_truncation(); self.tok.no_padding()
        so = ort.SessionOptions()
        if threads: so.intra_op_num_threads = threads
        self.sess = ort.InferenceSession(os.path.join(cache_dir, "model_quantized.onnx"), so, providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.sess.get_inputs()}

    def _run(self, chunks):
        L = max(len(c) for c in chunks)
        ids = np.zeros((len(chunks), L), dtype=np.int64); mask = np.zeros_like(ids)
        for i, c in enumerate(chunks): ids[i, :len(c)] = c; mask[i, :len(c)] = 1
        feed = {"input_ids": ids, "attention_mask": mask}
        if "token_type_ids" in self.inputs: feed["token_type_ids"] = np.zeros_like(ids)
        cls = self.sess.run(None, feed)[0][:, 0, :]                       # CLS pooling (how bge models are meant to be used)
        return cls / np.maximum(np.linalg.norm(cls, axis=1, keepdims=True), 1e-9)

    def embed(self, texts, batch=16, progress=None):
        """texts -> float32 array [len(texts), DIM] of unit vectors (mean of the window vectors, re-normalized)."""
        owner = []; chunks = []
        for i, t in enumerate(texts):
            for c in chunk_ids(self.tok.encode(t or "", add_special_tokens=False).ids):
                owner.append(i); chunks.append(c)
        order = sorted(range(len(chunks)), key=lambda k: len(chunks[k]))      # similar lengths together = little padding
        out = np.zeros((len(texts), DIM), dtype=np.float32)
        for a in range(0, len(order), batch):
            idx = order[a:a + batch]
            for k, v in zip(idx, self._run([chunks[k] for k in idx])): out[owner[k]] += v
            if progress and (a // batch) % 50 == 0: progress(a, len(order))
        return out / np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)
