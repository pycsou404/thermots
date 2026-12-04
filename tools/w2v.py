"""Lecture d'un modèle Word2Vec au format binaire C (sans gensim)."""
import numpy as np


def load_w2v(path):
    with open(path, "rb") as f:
        data = f.read()
    nl = data.index(b"\n")
    n, dim = map(int, data[:nl].split())
    pos = nl + 1
    words, offsets = [], []
    vbytes = dim * 4
    for _ in range(n):
        while data[pos] in (10, 32):  # sauter \n ou espaces résiduels
            pos += 1
        sp = data.index(b" ", pos)
        words.append(data[pos:sp].decode("utf-8", errors="replace"))
        offsets.append(sp + 1)
        pos = sp + 1 + vbytes
    buf = np.frombuffer(data, dtype=np.uint8)
    vecs = np.empty((n, dim), dtype=np.float32)
    for i, o in enumerate(offsets):
        vecs[i] = buf[o:o + vbytes].view(np.float32)
    return words, vecs
