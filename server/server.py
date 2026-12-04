"""Thermots — serveur multijoueur (GDD §4, phase 2).

Python standard uniquement (numpy facultatif, recommandé : calculs 100 fois plus rapides).
  - sert le jeu (dossier web/)
  - salons privés : code à 4 lettres, jusqu'à 8 joueurs, pas de compte
  - actions en POST /api/..., temps réel en Server-Sent Events (/api/events)
  - le mot secret ne quitte jamais le serveur pendant la partie (anti-triche léger)

Usage : python server/server.py [port] [--lan]   (port par défaut : 8137, ou variable PORT)
"""
import json
import os
import queue
import random
import sys
import threading
import time
import unicodedata
from array import array
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB = os.path.join(ROOT, "web")
DATA = os.path.join(WEB, "data")
KEY = 0x5A5A5A5A

MAX_PLAYERS = 8
ROOM_TTL = 3 * 3600          # salon supprimé après 3 h sans activité
GUESS_INTERVAL = 0.5         # 2 propositions par seconde max (GDD §8)
COMMON_LIMIT = 30000
AVATARS = list("🦊🐻🐼🦉🐸🐯🐙🦁🐧🐨🦄🐵🐲🐺🦝🐰")
MODES = {"course", "coop", "duel", "chrono", "inverse"}
MODE_NAMES = {"course": "Course", "coop": "Coopération", "duel": "10 mots duel",
              "chrono": "Contre-la-montre", "inverse": "Défi inversé"}
CHRONO_DEFAULT = 3            # minutes, si l'hôte n'a pas fixé de limite
INVERSE_TARGETS = 5           # défi inversé : 5 mots entre 40 et 60 °C

# ---------------------------------------------------------------- données
with open(os.path.join(DATA, "words.txt"), encoding="utf-8") as f:
    WORDS = f.read().split("\n")
WIDX = {w: i for i, w in enumerate(WORDS)}


def fold(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c))


FOLD = {}
for _i, _w in enumerate(WORDS):
    FOLD.setdefault(fold(_w), _i)

with open(os.path.join(DATA, "secrets.json"), encoding="utf-8") as f:
    _data = json.load(f)
SECRETS = [{**m, "i": m["i"] ^ KEY} for m in _data["secrets"]]
THEMES = {t["k"] for t in _data.get("themes", [])}


def mulberry32(a):
    """Même générateur que game.js : le Mot du jour est identique en solo et en multi."""
    a &= 0xFFFFFFFF

    def rnd():
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = (a ^ (a >> 15)) * (1 | a) & 0xFFFFFFFF
        t = ((t + ((t ^ (t >> 7)) * (61 | t) & 0xFFFFFFFF)) & 0xFFFFFFFF) ^ t
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296
    return rnd


def _daily_order():
    a = [m for m in SECRETS if "main" in m["t"]]
    rnd = mulberry32(20261101)
    for i in range(len(a) - 1, 0, -1):
        j = int(rnd() * (i + 1))
        a[i], a[j] = a[j], a[i]
    return a


DAILY_ORDER = _daily_order()


def daily_meta(n):
    return DAILY_ORDER[(max(1, n) - 1) % len(DAILY_ORDER)]

# Vecteurs compressés (voir tools/build.py) : uint32 N, uint32 D, float32[N] échelles, int8[N×D]
with open(os.path.join(DATA, "vectors.bin"), "rb") as f:
    _raw = f.read()
N_WORDS, DIM = int.from_bytes(_raw[0:4], "little"), int.from_bytes(_raw[4:8], "little")
try:
    import numpy as np  # facultatif : 100 fois plus rapide
    _scale = np.frombuffer(_raw, dtype="<f4", count=N_WORDS, offset=8)
    _q = np.frombuffer(_raw, dtype=np.int8, count=N_WORDS * DIM, offset=8 + 4 * N_WORDS).reshape(N_WORDS, DIM)
    VECS = _q.astype(np.float32) * _scale[:, None]

    def compute_sims(idx):
        return array("h", np.rint(VECS @ VECS[idx] * 10000).astype("<i2").tobytes())
except ImportError:
    np = None
    _scale = array("f")
    _scale.frombytes(_raw[8:8 + 4 * N_WORDS])
    _q = memoryview(_raw)[8 + 4 * N_WORDS:].cast("b")

    def compute_sims(idx):
        q = _q[idx * DIM:(idx + 1) * DIM].tolist()
        s0 = _scale[idx] * 10000
        out = array("h", bytes(2 * N_WORDS))
        for i in range(N_WORDS):
            row = _q[i * DIM:(i + 1) * DIM]
            out[i] = round(sum(a * b for a, b in zip(row, q)) * _scale[i] * s0)
        return out
if sys.byteorder != "little":
    raise SystemExit("Machine big-endian non prise en charge.")


class Secret:
    def __init__(self, meta):
        self.meta = meta
        self.idx = meta["i"]
        self.word = WORDS[self.idx]
        self.sims = compute_sims(self.idx)
        order = sorted(range(len(self.sims)), key=self.sims.__getitem__, reverse=True)
        self.order = [i for i in order[:1001] if i != self.idx][:1000]
        self.rank = {w: r + 1 for r, w in enumerate(self.order)}

    def evaluate(self, i):
        if i == self.idx:
            return {"temp": 100.0, "rank": 0, "zone": "trouve"}
        temp = self.sims[i] / 100
        rank = self.rank.get(i)
        if rank:
            zone = "brulant" if rank < 100 else "chaud" if rank < 500 else "tiede"
        else:
            zone = "froid" if temp >= 0 else "glacial"
        return {"temp": temp, "rank": rank, "zone": zone}


def normalize(raw):
    w = raw.strip().lower().replace("’", "'").replace("`", "'").replace("œ", "oe").replace("æ", "ae")
    return "-".join(w.split())


def lookup(w):
    if w in WIDX:
        return WIDX[w]
    return FOLD.get(fold(w))


def common_prefix(a, b):
    n = 0
    while n < len(a) and n < len(b) and a[n] == b[n]:
        n += 1
    return n


def too_close(secret_word, w):
    """Même racine que le mot secret (défi inversé : « maisonnette » pour « maison »)."""
    return w != secret_word and common_prefix(fold(w), fold(secret_word)) >= min(5, len(secret_word))


# ---------------------------------------------------------------- salons
LOCK = threading.RLock()
ROOMS = {}


class ApiError(Exception):
    pass


class Player:
    def __init__(self, pid, token, name, avatar):
        self.pid, self.token, self.name, self.avatar = pid, token, name, avatar
        self.queues = []
        self.reset()

    def reset(self):
        self.guesses = []      # historique perso (contre-la-montre : mot en cours seulement)
        self.count = 0
        self.wi = 0            # contre-la-montre : numéro du mot en cours dans la série
        self.found_words = []  # contre-la-montre : mots trouvés
        self.targets = 0       # défi inversé : mots entre 40 et 60 °C
        self.hints = []
        self.finished = False
        self.found_at = None
        self.top100 = False
        self.last_guess = 0.0

    @property
    def connected(self):
        return bool(self.queues)


class Room:
    def __init__(self, code):
        self.code = code
        self.players = {}
        self.host = None
        self.settings = {"mode": "course", "level": "courant", "theme": "", "time": 0, "hints": True, "reveal": True,
                         "source": "random", "day": 1}
        self.chain = []        # contre-la-montre : la même série de mots pour tous
        self.phase = "lobby"
        self.sec = None
        self.shared = []       # coop : historique commun
        self.shared_hints = []
        self.chat = []
        self.used = set()
        self.start = 0
        self.deadline = 0
        self.end = None
        self.round = 0
        self.touched = time.time()
        self.next_pid = 1

    # -- joueurs
    def add_player(self, token, name):
        for p in self.players.values():
            if p.token == token:
                if name:
                    p.name = self.unique_name(name, p)
                return p
        if len(self.players) >= MAX_PLAYERS:
            raise ApiError("Le salon est complet (8 joueurs).")
        pid = f"p{self.next_pid}"
        self.next_pid += 1
        taken = {p.avatar for p in self.players.values()}
        avatar = next((a for a in AVATARS if a not in taken), "🙂")
        p = Player(pid, token, self.unique_name(name, None), avatar)
        self.players[pid] = p
        if self.host is None:
            self.host = pid
        self.system(f"{p.name} a rejoint le salon.")
        return p

    def unique_name(self, name, me):
        name = " ".join(name.split())[:16] or "Joueur"
        others = {p.name for p in self.players.values() if p is not me}
        base, k = name, 2
        while name in others:
            name = f"{base[:13]}{k}"
            k += 1
        return name

    def remove_player(self, p):
        self.players.pop(p.pid, None)
        for q in p.queues:
            q.put(("kicked", {}))
        self.system(f"{p.name} a quitté le salon.")
        if self.host == p.pid:
            self.host = next(iter(self.players), None)
        if self.phase == "playing":
            self.check_end()

    def by_token(self, token):
        for p in self.players.values():
            if p.token == token:
                return p
        raise ApiError("Tu ne fais pas partie de ce salon.")

    # -- messages
    def system(self, text):
        self.chat.append({"sys": True, "text": text, "at": time.time()})
        self.chat = self.chat[-60:]

    def notice(self, text, skip=None):
        for p in self.players.values():
            if p is skip:
                continue
            for q in p.queues:
                q.put(("notice", {"text": text}))

    # -- partie
    def pick_meta(self):
        s = self.settings
        tag = "theme:" + s["theme"] if s["theme"] else s["level"]
        pool = [m for m in SECRETS if tag in m["t"]] or [m for m in SECRETS if "courant" in m["t"]]
        fresh = [m for m in pool if m["i"] not in self.used] or pool
        meta = random.choice(fresh)
        self.used.add(meta["i"])
        return meta

    def daily(self):
        return self.settings["source"] == "daily" and self.settings["mode"] in ("course", "coop", "duel")

    def sec_for(self, p):
        if self.settings["mode"] != "chrono":
            return self.sec
        while len(self.chain) <= p.wi:
            self.chain.append(Secret(self.pick_meta()))
        return self.chain[p.wi]

    def start_game(self):
        s = self.settings
        self.sec = Secret(daily_meta(s["day"]) if self.daily() else self.pick_meta())
        self.chain = [self.sec]
        for p in self.players.values():
            p.reset()
        self.shared, self.shared_hints = [], []
        self.phase = "playing"
        self.round += 1
        self.start = time.time()
        minutes = s["time"] or (CHRONO_DEFAULT if s["mode"] == "chrono" else 0)
        self.deadline = self.start + minutes * 60 if minutes else 0
        self.end = None
        extra = f" (Mot du jour n°{s['day']})" if self.daily() else ""
        self.system(f"Partie lancée : {MODE_NAMES[s['mode']]}{extra}.")

    def guess(self, p, raw):
        if self.phase != "playing":
            raise ApiError("Aucune partie en cours.")
        mode = self.settings["mode"]
        if p.finished:
            raise ApiError("Tu as terminé : attends les autres.")
        now = time.time()
        if now - p.last_guess < GUESS_INTERVAL:
            raise ApiError("Doucement ! 2 mots par seconde maximum.")
        w = normalize(raw)
        if not w:
            raise ApiError("Mot vide.")
        i = lookup(w)
        if i is None:
            return {"unknown": True, "msg": f"« {raw.strip()[:40]} » : mot inconnu, coup non compté."}
        history = self.shared if mode == "coop" else p.guesses
        for g in history:
            if g["idx"] == i:
                who = f" par {g['by']}" if mode == "coop" else ""
                return {"dup": True, "idx": i, "msg": f"« {g['word']} » déjà proposé{who}."}
        if mode == "inverse":
            if i == self.sec.idx:
                return {"unknown": True, "msg": "C'est le mot donné lui-même : interdit ici !"}
            if too_close(self.sec.word, WORDS[i]):
                return {"unknown": True, "msg": f"« {WORDS[i]} » a la même racine que le mot donné : refusé."}
        p.last_guess = now
        g = self.add_guess(p, i, hint=False)
        resp = {"guess": g}
        if i != WIDX.get(w):
            resp["msg"] = f"Compris comme « {WORDS[i]} »."
        if mode == "inverse":
            if 40 <= g["temp"] <= 60:
                g["target"] = True
                p.targets += 1
                resp["target"] = p.targets
                if p.targets >= INVERSE_TARGETS:
                    p.finished, p.found_at = True, now
                    self.finish(winner=p)
                elif p.targets == INVERSE_TARGETS - 1:
                    self.notice(f"{p.name} n'a plus qu'une cible à trouver !", skip=p)
            return resp
        if mode == "chrono":
            if g["zone"] == "trouve":
                p.found_words.append(g["word"])
                self.notice(f"{p.name} a trouvé son {len(p.found_words)}{'er' if len(p.found_words) == 1 else 'e'} mot !", skip=p)
                self.next_word(p)
                resp["next"] = len(p.found_words)
            elif g["rank"] and g["rank"] < 100:
                p.top100 = True
            return resp
        if g["zone"] == "trouve":
            p.finished, p.found_at = True, now
            if mode == "duel":
                self.notice(f"{p.name} a trouvé le mot en {p.count} coups !", skip=p)
                self.check_end()
            else:
                self.finish(winner=p)
        else:
            if g["rank"] and g["rank"] < 100 and not p.top100 and mode != "coop":
                p.top100 = True
                self.notice(f"{p.name} est dans le top 100 !", skip=p)
            if mode == "duel" and p.count >= 10:
                p.finished = True
                self.notice(f"{p.name} a joué ses 10 coups.", skip=p)
                self.check_end()
        return resp

    def next_word(self, p):
        """Contre-la-montre : passe au mot suivant de la série."""
        p.wi += 1
        p.guesses, p.hints, p.top100 = [], [], False
        self.sec_for(p)

    def skip(self, p):
        if self.phase != "playing" or self.settings["mode"] != "chrono" or p.finished:
            raise ApiError("Impossible de passer ici.")
        self.next_word(p)
        return {"skipped": True}

    def add_guess(self, p, i, hint):
        mode = self.settings["mode"]
        ev = self.sec_for(p).evaluate(i)
        if not hint:
            p.count += 1
        history = self.shared if mode == "coop" else p.guesses
        n = None
        if not hint:
            n = sum(1 for g in history if not g["hint"]) + 1
        g = {"idx": i, "word": WORDS[i], "n": n, "hint": hint, "by": p.name, "pid": p.pid,
             "at": round(time.time() - self.start, 1), **ev}
        history.append(g)
        return g

    def hint(self, p, kind):
        if self.phase != "playing" or not self.settings["hints"] or self.settings["mode"] in ("duel", "inverse"):
            raise ApiError("Indices désactivés.")
        sec = self.sec_for(p)
        coop = self.settings["mode"] == "coop"
        used = self.shared_hints if coop else p.hints
        if kind == "voisin":
            history = self.shared if coop else p.guesses
            guessed = {g["idx"] for g in history}
            sw = fold(sec.word)
            def ok(i):
                return i not in guessed and i < COMMON_LIMIT and common_prefix(fold(WORDS[i]), sw) < min(5, len(sw))
            cands = [i for i in sec.order[15:100] if ok(i)] or [i for i in sec.order[:100] if i not in guessed]
            if not cands:
                raise ApiError("Plus de voisins à révéler.")
            used.append("voisin")
            g = self.add_guess(p, random.choice(cands), hint=True)
            if coop:
                self.system(f"{p.name} a révélé un mot voisin : {g['word']}.")
            return {"guess": g}
        if kind in ("cat", "lettre"):
            if kind not in used:
                used.append(kind)
                if coop:
                    self.system(f"{p.name} a demandé un indice.")
            return {}
        raise ApiError("Indice inconnu.")

    def check_end(self):
        if self.phase != "playing":
            return
        if self.settings["mode"] == "duel" and self.players and all(p.finished for p in self.players.values()):
            self.finish()

    def finish(self, winner=None, timeout=False):
        if self.phase != "playing":
            return
        self.phase = "ended"
        mode = self.settings["mode"]
        ps = list(self.players.values())

        def best(p):
            hist = [g for g in (self.shared if mode == "coop" else p.guesses) if mode != "coop" or g["pid"] == p.pid]
            return max((g["temp"] for g in hist), default=-100.0)

        if mode == "chrono":
            ranking = sorted(ps, key=lambda p: (-len(p.found_words), p.count))
            if ranking and ranking[0].found_words:
                winner = ranking[0]
        elif mode == "inverse":
            ranking = sorted(ps, key=lambda p: (p is not winner, -p.targets, p.count))
        elif mode == "course":
            ranking = sorted(ps, key=lambda p: (p is not winner, -best(p), p.count))
        elif mode == "duel":
            ranking = sorted(ps, key=lambda p: (p.found_at is None, -best(p), p.count, p.found_at or 0))
        else:
            ranking = sorted(ps, key=lambda p: (p is not winner, -best(p)))
        all_guesses = self.shared if mode == "coop" else [g for p in ps for g in p.guesses]
        real = [g for g in all_guesses if not g["hint"]]
        funniest = min(real, key=lambda g: g["temp"]) if real else None
        curves = {}
        for p in ps:
            src = self.shared if mode == "coop" else p.guesses
            curves[p.pid] = [round(g["temp"], 2) for g in src if g["pid"] == p.pid and not g["hint"]]
        if mode == "chrono":
            n = len(winner.found_words) if winner else 0
            title = f"{winner.name} gagne avec {n} mot{'s' if n > 1 else ''} !" if winner else "Personne n'a trouvé de mot…"
        elif mode == "inverse":
            if winner is not None:
                title = f"{winner.name} a trouvé ses {INVERSE_TARGETS} cibles en premier !"
            elif ranking and ranking[0].targets:
                title = f"Temps écoulé : {ranking[0].name} avait {ranking[0].targets} cible{'s' if ranking[0].targets > 1 else ''} !"
            else:
                title = "Temps écoulé !"
        elif mode == "coop":
            won = winner is not None
            title = f"Trouvé ensemble par {winner.name} !" if won else "Temps écoulé…"
        elif winner is not None:
            title = f"{winner.name} gagne la course !"
        elif mode == "duel" and ranking:
            title = f"{ranking[0].name} remporte le duel !"
        else:
            title = "Temps écoulé !"
        if mode == "chrono":
            last = max((p.wi for p in ps), default=0)
            secret = " · ".join(s.word for s in self.chain[:last + 1])
            curves = {}
        else:
            secret = self.sec.word
        if timeout and mode == "course" and ranking:
            title = f"Temps écoulé : {ranking[0].name} était le plus chaud !"
        self.end = {
            "title": title,
            "secret": secret,
            "winner": winner.pid if winner else (ranking[0].pid if ranking and mode == "duel" else None),
            "ranking": [{"pid": p.pid, "name": p.name, "avatar": p.avatar, "best": round(best(p), 2),
                         "count": p.count, "found": p.found_at is not None or p is winner,
                         "score": len(p.found_words) if mode == "chrono" else p.targets,
                         "words": p.found_words} for p in ranking],
            "curves": curves,
            "funniest": {"word": funniest["word"], "by": funniest["by"], "temp": funniest["temp"]} if funniest else None,
            "top": [] if mode == "chrono" else [[WORDS[i], self.sec.sims[i] / 100] for i in self.sec.order[:10]],
            "total": len(real),
            "duration": round(time.time() - self.start),
        }
        if mode == "chrono":
            self.system(f"Les mots étaient : {secret}.")
        elif mode != "inverse":
            self.system(f"Le mot secret était « {self.sec.word} ».")

    # -- vue par joueur : chacun ne reçoit que ce qu'il a le droit de voir
    def view(self, me):
        mode = self.settings["mode"]
        players = []
        for p in self.players.values():
            src = [g for g in self.shared if g["pid"] == p.pid] if mode == "coop" else p.guesses
            b = max(src, key=lambda g: g["temp"], default=None)
            players.append({
                "pid": p.pid, "name": p.name, "avatar": p.avatar, "connected": p.connected,
                "host": p.pid == self.host, "count": sum(1 for g in src if not g["hint"]) if mode == "coop" else p.count,
                "best": round(b["temp"], 2) if b else None, "zone": b["zone"] if b else None,
                "rank": b["rank"] if b else None, "finished": p.finished,
                "score": len(p.found_words) if mode == "chrono" else p.targets,
            })
        coop = mode == "coop"
        hints_used = self.shared_hints if coop else me.hints
        revealed = {}
        if self.sec and self.phase != "lobby":
            sec = self.sec_for(me)
            if "cat" in hints_used:
                revealed["cat"] = sec.meta.get("p", "nom")
            if "lettre" in hints_used:
                revealed["lettre"] = [sec.word[0].upper(), len(sec.word)]
        private = mode in ("chrono", "inverse")  # chacun son mot (chrono) ou les cibles se copieraient (inversé)
        return {
            "code": self.code, "me": me.pid, "host": self.host, "phase": self.phase, "round": self.round,
            "settings": self.settings, "players": players,
            "guesses": self.shared if coop else (
                sorted((g for p in self.players.values() for g in p.guesses), key=lambda g: g["at"])
                if self.settings["reveal"] and not private else me.guesses),
            "given": self.sec.word if mode == "inverse" and self.sec and self.phase != "lobby" else None,
            "wordNo": me.wi + 1, "found": me.found_words, "targets": me.targets,
            "myCount": me.count, "finished": me.finished,
            "hints": len(hints_used), "revealed": revealed,
            "endsIn": int((self.deadline - time.time()) * 1000) if self.deadline and self.phase == "playing" else None,
            "elapsed": int((time.time() - self.start) * 1000) if self.phase == "playing" else None,
            "chat": self.chat[-40:],
            "end": self.end,
        }

    def broadcast(self):
        self.touched = time.time()
        for p in self.players.values():
            if p.queues:
                v = self.view(p)
                for q in p.queues:
                    q.put(("state", v))


def new_code():
    letters = "ABCDEFGHJKLMNPQRSTUVWXYZ"  # sans I ni O pour éviter les confusions
    while True:
        c = "".join(random.choice(letters) for _ in range(4))
        if c not in ROOMS:
            return c


def get_room(code):
    r = ROOMS.get(str(code or "").upper().strip())
    if not r:
        raise ApiError("Salon introuvable. Vérifie le code.")
    return r


def clean_settings(room, s):
    cur = dict(room.settings)
    if s.get("mode") in MODES:
        cur["mode"] = s["mode"]
    if s.get("level") in ("courant", "difficile"):
        cur["level"] = s["level"]
    if "theme" in s:
        cur["theme"] = s["theme"] if s["theme"] in THEMES else ""
    if "time" in s:
        try:
            cur["time"] = max(0, min(30, int(s["time"])))
        except (TypeError, ValueError):
            pass
    if "hints" in s:
        cur["hints"] = bool(s["hints"])
    if "reveal" in s:
        cur["reveal"] = bool(s["reveal"])
    if s.get("source") in ("random", "daily"):
        cur["source"] = s["source"]
    if "day" in s:
        try:
            cur["day"] = max(1, min(100000, int(s["day"])))
        except (TypeError, ValueError):
            pass
    return cur


# ---------------------------------------------------------------- API
def api(path, body):
    token = str(body.get("token", ""))[:64]
    if len(token) < 16:
        raise ApiError("Jeton invalide.")
    if path == "/api/create":
        room = Room(new_code())
        ROOMS[room.code] = room
        p = room.add_player(token, str(body.get("name", "")))
        return {"code": room.code, "pid": p.pid}
    room = get_room(body.get("code"))
    if path == "/api/join":
        p = room.add_player(token, str(body.get("name", "")))
        room.broadcast()
        return {"code": room.code, "pid": p.pid}
    p = room.by_token(token)
    is_host = p.pid == room.host
    res = {}
    if path == "/api/settings":
        if not is_host:
            raise ApiError("Seul l'hôte peut changer les paramètres.")
        if room.phase == "playing":
            raise ApiError("Partie en cours.")
        room.settings = clean_settings(room, body.get("settings") or {})
    elif path == "/api/start":
        if not is_host:
            raise ApiError("Seul l'hôte peut lancer la partie.")
        if room.phase == "playing":
            raise ApiError("Partie déjà lancée.")
        room.start_game()
    elif path == "/api/lobby":
        if not is_host:
            raise ApiError("Seul l'hôte peut faire ça.")
        if room.phase == "playing":
            room.finish()
        room.phase = "lobby"
    elif path == "/api/guess":
        res = room.guess(p, str(body.get("word", ""))[:60])
    elif path == "/api/skip":
        res = room.skip(p)
    elif path == "/api/hint":
        res = room.hint(p, str(body.get("kind", "")))
    elif path == "/api/chat":
        text = " ".join(str(body.get("text", "")).split())[:200]
        if text:
            room.chat.append({"pid": p.pid, "name": p.name, "avatar": p.avatar, "text": text, "at": time.time()})
            room.chat = room.chat[-60:]
    elif path == "/api/leave":
        room.remove_player(p)
        if not room.players:
            ROOMS.pop(room.code, None)
            return {}
    else:
        raise ApiError("Route inconnue.")
    room.broadcast()
    return res


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB, **kw)

    def log_message(self, fmt, *args):
        if "/api/" in (self.path or "") and "/api/events" not in self.path:
            return
        sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        if (self.path or "").startswith("/api/"):
            # le jeu peut être servi ailleurs (GitHub Pages) : on autorise les appels d'un autre domaine
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def send_json(self, status, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > 10000:
                raise ApiError("Requête trop grosse.")
            body = json.loads(self.rfile.read(n) or b"{}")
            with LOCK:
                res = api(path, body)
            self.send_json(200, res)
        except ApiError as e:
            self.send_json(400, {"error": str(e)})
        except (ValueError, json.JSONDecodeError):
            self.send_json(400, {"error": "Requête invalide."})

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/api/ping":
            return self.send_json(200, {"ok": True})
        if u.path != "/api/events":
            return super().do_GET()
        qs = parse_qs(u.query)
        try:
            with LOCK:
                room = get_room(qs.get("code", [""])[0])
                p = room.by_token(qs.get("token", [""])[0])
                q = queue.Queue()
                p.queues.append(q)
                room.broadcast()
        except ApiError as e:
            return self.send_json(404, {"error": str(e)})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        try:
            self.wfile.write(b"retry: 1500\n\n")
            self.wfile.flush()
            while True:
                try:
                    kind, payload = q.get(timeout=15)
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                data = json.dumps(payload, ensure_ascii=False)
                self.wfile.write(f"event: {kind}\ndata: {data}\n\n".encode("utf-8"))
                self.wfile.flush()
                if kind == "kicked":
                    break
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            with LOCK:
                if q in p.queues:
                    p.queues.remove(q)
                if room.code in ROOMS:
                    room.broadcast()


def ticker():
    """Fin des parties chronométrées et ménage des salons abandonnés."""
    while True:
        time.sleep(1)
        now = time.time()
        with LOCK:
            for code, room in list(ROOMS.items()):
                if room.phase == "playing" and room.deadline and now >= room.deadline:
                    room.finish(timeout=True)
                    room.broadcast()
                elif now - room.touched > ROOM_TTL and not any(p.connected for p in room.players.values()):
                    del ROOMS[code]


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    # Hébergeurs (Render, Fly.io…) : ils fournissent le port dans PORT et il faut écouter partout.
    port = int(args[0]) if args else int(os.environ.get("PORT", 8137))
    # En local, seul ce PC y accède par défaut ; --lan ouvre le serveur au réseau local.
    host = "0.0.0.0" if ("--lan" in sys.argv or "PORT" in os.environ) else "127.0.0.1"
    threading.Thread(target=ticker, daemon=True).start()
    srv = ThreadingHTTPServer((host, port), Handler)
    srv.daemon_threads = True
    print(f"Thermots sur http://localhost:{port}  ({len(WORDS)} mots, {len(SECRETS)} secrets)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
