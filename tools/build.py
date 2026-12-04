"""Préparation des données du jeu.

Écrit dans web/data/ :
  words.txt     dictionnaire jouable (ordre de fréquence décroissante)
  vectors.bin   vecteurs des mots, compressés en int8 (≈ 16 Mo) :
                  uint32 N, uint32 D, float32[N] échelle par mot, int8[N×D] composantes
                similarité(a, b) = (qa · qb) × échelle_a × échelle_b
  secrets.json  mots secrets (index masqué par XOR 0x5A5A5A5A), tags, nature, thèmes

Le navigateur (solo) et le serveur (multi) calculent les températures à partir des vecteurs :
un seul fichier à télécharger, compatible avec GitHub Pages.

Usage : python build.py   (depuis le dossier tools)
"""
import json
import os
import re
import sys

import numpy as np

from w2v import load_w2v
import secrets_list as S
import secrets_bank as B

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL = os.path.join(ROOT, "data", "frwac200.bin")
OUT = os.path.join(ROOT, "web", "data")
DICT_SIZE = 80000  # mots jouables, par fréquence décroissante
KEY = 0x5A5A5A5A
COMMON_RANK = 12000      # au-delà, un mot secret est classé « difficile »
MAX_SECRET_RANK = 45000  # au-delà, trop rare pour être un mot secret
# Mots de 2 lettres gardés (les autres sont surtout des abréviations : bd, km, etc.)
TWO_LETTERS = {"or", "os", "an", "if", "ré", "mi", "fa", "do", "ut"}

WORD_RE = re.compile(r"^[a-zàâäçéèêëîïôöùûüÿœæ]+(-[a-zàâäçéèêëîïôöùûüÿœæ]+)?$")


def write_vectors(mat, path):
    """Vecteurs unitaires compressés en int8 avec une échelle par mot (erreur ≈ 0,1 °C)."""
    scale = np.abs(mat).max(axis=1) / 127.0
    q = np.clip(np.rint(mat / scale[:, None]), -127, 127).astype(np.int8)
    with open(path, "wb") as f:
        f.write(np.array(mat.shape, dtype="<u4").tobytes())
        f.write(scale.astype("<f4").tobytes())
        f.write(q.tobytes())
    # contrôle de précision sur quelques paires
    rq = q.astype(np.float32) * scale[:, None]
    err = np.abs((rq[:2000] @ rq[:50].T) - (mat[:2000] @ mat[:50].T)).max()
    print(f"vectors.bin : {os.path.getsize(path) / 1e6:.1f} Mo, écart max {err * 100:.2f} °C")


LEXIQUE = os.path.join(ROOT, "data", "lexique", "Lexique383.tsv")
LEX_MIN_FREQ = {"nom": 2.0, "verbe": 2.0, "adjectif": 3.0}  # occurrences par million (films + livres) / 2
LEX_COMMON_FREQ = 12.0   # au-dessus : mot « courant »


def load_lexique():
    """Lexique383 (lexique.org, CC BY-SA 4.0) : nature et fréquence de chaque forme.

    Renvoie ({mot: (catégorie, fréquence)} pour les lemmes utilisables, {mot: fréquence max toutes catégories}).
    Un mot n'est retenu que si la catégorie choisie est sa lecture la plus fréquente
    (« porter » est surtout un verbe, « fini » surtout un participe).
    """
    import csv
    if not os.path.exists(LEXIQUE):
        return {}, {}
    best = {}      # ortho -> (fréquence, catégorie de la lecture dominante)
    usable = {}    # ortho -> (catégorie, fréquence)
    with open(LEXIQUE, encoding="utf-8") as f:
        for r in csv.DictReader(f, delimiter=chr(9)):
            o, c = r["ortho"], r["cgram"]
            fr = (float(r["freqfilms2"] or 0) + float(r["freqlivres"] or 0)) / 2
            if fr > best.get(o, (-1, ""))[0]:
                best[o] = (fr, c)
            if o != r["lemme"] or " " in o:
                continue
            if c == "NOM" and r["nombre"] != "p":
                k = "nom"
            elif c == "VER":
                k = "verbe"
            elif c == "ADJ" and r["genre"] != "f" and r["nombre"] != "p":
                k = "adjectif"
            else:
                continue
            if fr > usable.get(o, ("", -1))[1]:
                usable[o] = (k, fr)
    code = {"nom": "NOM", "verbe": "VER", "adjectif": "ADJ"}
    usable = {o: (k, fr) for o, (k, fr) in usable.items() if best[o][1] == code[k]}
    return usable, {o: v[0] for o, v in best.items()}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    words, vecs = load_w2v(MODEL)
    black = set(S.BLACKLIST)

    keep = []
    for i, w in enumerate(words):
        if (len(w) >= 3 or w in TWO_LETTERS) and WORD_RE.match(w) and w not in black:
            keep.append(i)
            if len(keep) >= DICT_SIZE:
                break
    dict_words = [words[i] for i in keep]
    index = {w: k for k, w in enumerate(dict_words)}
    mat = vecs[keep]
    mat /= np.linalg.norm(mat, axis=1, keepdims=True)

    # --- mots écrits à la main (secrets_list + secrets_bank)
    hand_nouns, hand_verbs, hand_adjs = set(), set(), set()
    themes = {}
    for lst in (S.COURANT, S.DIFFICILE):
        hand_nouns.update(lst)
    for fam, txt in B.NOMS.items():
        ws = txt.split()
        hand_nouns.update(ws)
        if fam in B.THEME_LABELS:
            themes.setdefault(fam, set()).update(ws)
    for fam, ws in S.THEMES.items():
        themes.setdefault(fam, set()).update(ws)
        hand_nouns.update(w for w in ws if w not in S.VERBE and w not in S.ADJECTIF)
    hand_verbs.update(S.VERBE, B.VERBES)
    hand_adjs.update(S.ADJECTIF, B.ADJECTIFS)
    hand_nouns -= hand_verbs | hand_adjs

    lex, lexfreq = load_lexique()
    exclude = black | set(S.SECRET_EXCLUDE)
    cats = {}
    def add(ws, tag):
        for w in ws:
            if w in exclude or w not in index or index[w] >= MAX_SECRET_RANK:
                continue
            cats.setdefault(w, set()).add(tag)
    add(hand_nouns, "nom")
    add(hand_verbs, "verbe")
    add(hand_adjs, "adjectif")
    for w in list(cats):
        cats[w].add("main")   # écrit à la main : réservé au Mot du jour
    # catégorie exacte d'après le lexique pour les mots écrits à la main
    for w, tags in cats.items():
        if w in lex:
            tags -= {"nom", "verbe", "adjectif"}
            tags.add(lex[w][0])
    # mots du lexique : fréquents, catégorie dominante
    for w, (k, fr) in lex.items():
        if fr >= LEX_MIN_FREQ[k] and WORD_RE.match(w) and w not in cats and not w.endswith("ième"):
            add([w], k)
            if w in cats:
                cats[w].add("lex")
    for fam, ws in themes.items():
        add(ws, "theme:" + fam)
    # niveau selon la fréquence dans le corpus
    for w, tags in cats.items():
        common = lexfreq[w] >= LEX_COMMON_FREQ if w in lexfreq else index[w] < COMMON_RANK
        tags.add("courant" if common else "difficile")
    missing = sorted(w for w in hand_nouns | hand_verbs | hand_adjs if w not in index)

    import shutil
    shutil.rmtree(os.path.join(OUT, "s"), ignore_errors=True)  # ancien format (un fichier par secret)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, "words.txt"), "w", encoding="utf-8", newline=chr(10)) as f:
        f.write(chr(10).join(dict_words))
    write_vectors(mat, os.path.join(OUT, "vectors.bin"))

    secrets = []
    for w in sorted(cats):
        tags = cats[w]
        pos = "verbe" if "verbe" in tags else "adjectif" if "adjectif" in tags else "nom"
        # i : index du mot dans words.txt, masqué pour que la liste ne se lise pas en clair
        secrets.append({"i": index[w] ^ KEY, "t": sorted(t for t in tags if t not in ("nom", "verbe", "adjectif")), "p": pos})

    with open(os.path.join(OUT, "secrets.json"), "w", encoding="utf-8") as f:
        labels = {**{k: k.capitalize() for k in S.THEMES}, **B.THEME_LABELS}
        counts = {fam: sum(1 for m in secrets if "theme:" + fam in m["t"]) for fam in themes}
        theme_list = [{"k": fam, "label": labels.get(fam, fam), "n": n} for fam, n in counts.items() if n >= 15]
        json.dump({"dictSize": len(dict_words), "themes": theme_list, "secrets": secrets}, f, ensure_ascii=False)

    print(f"dictionnaire : {len(dict_words)} mots")
    print(f"secrets : {len(secrets)} écrits ({sum('main' in m['t'] for m in secrets)} à la main, {sum('lex' in m['t'] for m in secrets)} du lexique)")
    print(f"  noms {sum(m['p'] == 'nom' for m in secrets)}, verbes {sum(m['p'] == 'verbe' for m in secrets)}, adjectifs {sum(m['p'] == 'adjectif' for m in secrets)}")
    print(f"  courants : {sum('courant' in m['t'] for m in secrets)}, difficiles : {sum('difficile' in m['t'] for m in secrets)}")
    print(f"  thèmes : {len(theme_list)}")
    if missing:
        print("absents du modèle (ignorés) :", " ".join(missing))


if __name__ == "__main__":
    main()
