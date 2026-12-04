"""Thermots — comptes, statistiques, MMR, classements et tableau de bord admin.

Tout ce qui touche à la base de données, sans rien savoir des salons (server.py s'en charge).
"""
import hashlib
import hmac
import os
import re
import secrets
import smtplib
import ssl
import sys
import time
from collections import defaultdict
from email.message import EmailMessage

import db

SESSION_DAYS = 60
RESET_MINUTES = 60
ADMIN_EMAILS = {e.strip().lower() for e in os.environ.get("ADMIN_EMAILS", "").split(",") if e.strip()}
SITE_URL = os.environ.get("SITE_URL", "").strip()
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")
NAME_RE = re.compile(r"^[\w\-. ]{3,16}$", re.UNICODE)

MMR_START = 1000
# Rangs (MMR minimum, nom). « Non classé » tant que moins de PLACEMENT parties classées.
RANKS = [(0, "Bronze"), (900, "Argent"), (1100, "Or"), (1300, "Platine"), (1500, "Diamant"), (1700, "Maître")]
PLACEMENT = 3


class AuthError(Exception):
    pass


# ---------------------------------------------------------------- mots de passe et jetons
def hash_pw(pw):
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode("utf-8"), salt=salt, n=2 ** 14, r=8, p=1, maxmem=64 * 1024 * 1024)
    return f"scrypt${salt.hex()}${h.hex()}"


def check_pw(pw, stored):
    try:
        _, salt, h = stored.split("$")
        got = hashlib.scrypt(pw.encode("utf-8"), salt=bytes.fromhex(salt), n=2 ** 14, r=8, p=1, maxmem=64 * 1024 * 1024)
        return hmac.compare_digest(got.hex(), h)
    except (ValueError, TypeError):
        return False


def _th(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# Limite d'essais de connexion : 8 par tranche de 5 minutes et par adresse IP
_attempts = defaultdict(list)


def _throttle(key, limit=8, window=300):
    t = time.time()
    lst = [x for x in _attempts[key] if t - x < window]
    if len(lst) >= limit:
        raise AuthError("Trop d'essais. Réessaie dans quelques minutes.")
    lst.append(t)
    _attempts[key] = lst


def rank_of(mmr, games):
    if games < PLACEMENT:
        return {"name": "Non classé", "tier": "none", "left": PLACEMENT - games}
    name = RANKS[0][1]
    for floor, n in RANKS:
        if mmr >= floor:
            name = n
    nxt = next((f for f, _ in RANKS if f > mmr), None)
    return {"name": name, "tier": name.lower().replace("î", "i"), "next": nxt}


def public_user(row):
    uid, email, name, is_admin, mmr, games = row
    return {"id": uid, "email": email, "name": name, "admin": bool(is_admin), "mmr": mmr,
            "rankedGames": games, "rank": rank_of(mmr, games)}


USER_COLS = "id, email, name, is_admin, mmr, ranked_games"


# ---------------------------------------------------------------- comptes
def _new_session(uid):
    token = secrets.token_urlsafe(32)
    t = time.time()
    db.run("INSERT INTO sessions (token_hash, user_id, created, expires) VALUES (?, ?, ?, ?)",
           (_th(token), uid, t, t + SESSION_DAYS * 86400))
    return token


def register(email, name, password, ip):
    _throttle("reg:" + ip, limit=20, window=3600)
    email = str(email or "").strip().lower()
    name = " ".join(str(name or "").split())
    password = str(password or "")
    if not EMAIL_RE.match(email):
        raise AuthError("Adresse e-mail invalide.")
    if not NAME_RE.match(name):
        raise AuthError("Pseudo : 3 à 16 caractères (lettres, chiffres, espace, - _ .).")
    if len(password) < 8:
        raise AuthError("Mot de passe : 8 caractères minimum.")
    if len(password) > 200:
        raise AuthError("Mot de passe trop long.")
    if db.one("SELECT 1 FROM users WHERE email = ?", (email,)):
        raise AuthError("Un compte existe déjà avec cette adresse.")
    if db.one("SELECT 1 FROM users WHERE name_lc = ?", (name.lower(),)):
        raise AuthError("Ce pseudo est déjà pris.")
    t = time.time()
    uid = db.insert("INSERT INTO users (email, name, name_lc, pw_hash, created, last_seen, is_admin, mmr) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (email, name, name.lower(), hash_pw(password), t, t, int(email in ADMIN_EMAILS), MMR_START))
    return _new_session(uid), get_user(uid)


def login(email, password, ip):
    _throttle("login:" + ip)
    email = str(email or "").strip().lower()
    row = db.one("SELECT id, pw_hash, banned FROM users WHERE email = ?", (email,))
    if not row or not check_pw(str(password or ""), row[1]):
        raise AuthError("E-mail ou mot de passe incorrect.")
    if row[2]:
        raise AuthError("Ce compte a été suspendu.")
    if email in ADMIN_EMAILS:
        db.run("UPDATE users SET is_admin = 1 WHERE id = ?", (row[0],))
    return _new_session(row[0]), get_user(row[0])


def logout(token):
    if token:
        db.run("DELETE FROM sessions WHERE token_hash = ?", (_th(token),))


def get_user(uid):
    row = db.one(f"SELECT {USER_COLS} FROM users WHERE id = ?", (uid,))
    return public_user(row) if row else None


_seen = {}


def user_from_token(token):
    """Utilisateur connecté (ou None). Met à jour « vu pour la dernière fois » au plus une fois par minute."""
    if not token or len(token) < 20:
        return None
    row = db.one(f"SELECT u.id, u.email, u.name, u.is_admin, u.mmr, u.ranked_games, u.banned FROM sessions s "
                 f"JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?", (_th(token), time.time()))
    if not row or row[6]:
        return None
    t = time.time()
    if t - _seen.get(row[0], 0) > 60:
        _seen[row[0]] = t
        db.later(db.run, "UPDATE users SET last_seen = ? WHERE id = ?", (t, row[0]))
    return public_user(row[:6])


def change_name(user, name):
    name = " ".join(str(name or "").split())
    if not NAME_RE.match(name):
        raise AuthError("Pseudo : 3 à 16 caractères (lettres, chiffres, espace, - _ .).")
    other = db.one("SELECT id FROM users WHERE name_lc = ?", (name.lower(),))
    if other and other[0] != user["id"]:
        raise AuthError("Ce pseudo est déjà pris.")
    db.run("UPDATE users SET name = ?, name_lc = ? WHERE id = ?", (name, name.lower(), user["id"]))
    return get_user(user["id"])


def change_password(user, old, new):
    row = db.one("SELECT pw_hash FROM users WHERE id = ?", (user["id"],))
    if not row or not check_pw(str(old or ""), row[0]):
        raise AuthError("Mot de passe actuel incorrect.")
    if len(str(new or "")) < 8:
        raise AuthError("Mot de passe : 8 caractères minimum.")
    db.run("UPDATE users SET pw_hash = ? WHERE id = ?", (hash_pw(str(new)), user["id"]))


# ---------------------------------------------------------------- mot de passe oublié
def mail_configured():
    return bool(os.environ.get("SMTP_HOST") and os.environ.get("MAIL_FROM"))


def send_mail(to, subject, text):
    msg = EmailMessage()
    msg["From"] = os.environ["MAIL_FROM"]
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    host, port = os.environ["SMTP_HOST"], int(os.environ.get("SMTP_PORT", "587"))
    with smtplib.SMTP(host, port, timeout=20) as s:
        s.starttls(context=ssl.create_default_context())
        if os.environ.get("SMTP_USER"):
            s.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASS", ""))
        s.send_message(msg)


def forgot(email, ip, site):
    _throttle("forgot:" + ip, limit=5, window=3600)
    email = str(email or "").strip().lower()
    row = db.one("SELECT id FROM users WHERE email = ? AND banned = 0", (email,))
    if not row:
        return  # même réponse que si le compte existe : on ne révèle pas qui est inscrit
    token = secrets.token_urlsafe(32)
    db.run("INSERT INTO resets (token_hash, user_id, expires) VALUES (?, ?, ?)",
           (_th(token), row[0], time.time() + RESET_MINUTES * 60))
    link = f"{(SITE_URL or site).rstrip('/')}/?reset={token}"
    text = (f"Bonjour,\n\nPour choisir un nouveau mot de passe Thermots, ouvre ce lien (valable {RESET_MINUTES} minutes) :\n\n"
            f"{link}\n\nSi tu n'as rien demandé, ignore ce message.\n")
    if mail_configured():
        db.later(send_mail, email, "Thermots : nouveau mot de passe", text)
    else:
        sys.stderr.write(f"[mail non configuré] lien de réinitialisation pour {email} : {link}\n")


def reset_password(token, password):
    if len(str(password or "")) < 8:
        raise AuthError("Mot de passe : 8 caractères minimum.")
    row = db.one("SELECT user_id FROM resets WHERE token_hash = ? AND expires > ?", (_th(str(token or "")), time.time()))
    if not row:
        raise AuthError("Lien expiré ou déjà utilisé. Refais une demande.")
    db.run("DELETE FROM resets WHERE user_id = ?", (row[0],))
    db.run("DELETE FROM sessions WHERE user_id = ?", (row[0],))
    db.run("UPDATE users SET pw_hash = ? WHERE id = ?", (hash_pw(str(password)), row[0]))
    return _new_session(row[0]), get_user(row[0])


# ---------------------------------------------------------------- enregistrement des parties
def record_game(kind, mode, word_idx, duration, players, guessed=()):
    """players : liste de dicts {user_id, won, place, guesses, hints, score, mmr_before, mmr_delta}."""
    t = time.time()
    gid = db.insert("INSERT INTO games (kind, mode, word_idx, n_players, duration, created) VALUES (?, ?, ?, ?, ?, ?)",
                    (kind, mode, word_idx, len(players), duration, t))
    for p in players:
        db.run("INSERT INTO plays (game_id, user_id, kind, mode, word_idx, won, place, n_players, guesses, hints, score, duration, "
               "mmr_before, mmr_delta, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
               (gid, p.get("user_id"), kind, mode, word_idx, int(bool(p.get("won"))), p.get("place", 1), len(players),
                p.get("guesses", 0), p.get("hints", 0), float(p.get("score", 0)), duration,
                p.get("mmr_before"), p.get("mmr_delta"), t))
    count_guesses(guessed)


def count_guesses(guessed):
    counts = defaultdict(int)
    for i in guessed:
        counts[int(i)] += 1
    for i, n in counts.items():
        db.run("INSERT INTO guess_counts (word_idx, n) VALUES (?, ?) ON CONFLICT (word_idx) DO UPDATE SET n = guess_counts.n + ?",
               (i, n, n))


def visit(vid):
    vid = str(vid or "")[:40]
    if len(vid) < 8:
        return
    day = time.strftime("%Y-%m-%d", time.gmtime())
    db.later(db.run, "INSERT INTO visits (day, vid) VALUES (?, ?) ON CONFLICT (day, vid) DO NOTHING", (day, vid))


# ---------------------------------------------------------------- MMR (Elo à plusieurs joueurs)
def mmr_changes(ordered_users):
    """ordered_users : [(user_id, mmr, ranked_games)] du 1er au dernier. Renvoie {user_id: delta}.

    Chaque joueur affronte virtuellement tous les autres : +1 contre ceux qu'il devance, 0 sinon.
    Facteur K plus fort pendant les premières parties pour se placer vite.
    """
    n = len(ordered_users)
    deltas = {}
    for i, (uid, r, games) in enumerate(ordered_users):
        k = 48 if games < 10 else 32
        total = 0.0
        for j, (_, rj, _) in enumerate(ordered_users):
            if i == j:
                continue
            expected = 1 / (1 + 10 ** ((rj - r) / 400))
            total += (1.0 if i < j else 0.0) - expected
        deltas[uid] = round(k * total / max(1, n - 1))
    return deltas


def users_mmr(ids):
    if not ids:
        return {}
    rows = db.all_(f"SELECT id, mmr, ranked_games FROM users WHERE id IN ({','.join('?' * len(ids))})", ids)
    return {r[0]: (r[1], r[2]) for r in rows}


def apply_mmr(deltas):
    for uid, d in deltas.items():
        db.run("UPDATE users SET mmr = mmr + ?, ranked_games = ranked_games + 1 WHERE id = ?", (d, uid))


# ---------------------------------------------------------------- statistiques d'un joueur
MODE_LABELS = {"daily": "Mot du jour", "libre": "Libre", "dix": "10 mots", "chrono": "Contre-la-montre", "theme": "Thème",
               "inverse": "Défi inversé", "course": "Course", "coop": "Coopération", "duel": "10 mots duel"}


def week_start(t=None):
    """Lundi 00:00 UTC de la semaine en cours."""
    t = time.time() if t is None else t
    g = time.gmtime(t)
    return (int(t) // 86400 - g.tm_wday) * 86400


def player_stats(uid, words):
    u = get_user(uid)
    if not u:
        raise AuthError("Joueur introuvable.")
    rows = db.all_("SELECT kind, mode, won, place, n_players, guesses, hints, score, duration, mmr_delta, created, word_idx "
                   "FROM plays WHERE user_id = ? ORDER BY created DESC", (uid,))
    by = {}
    for kind, mode, won, place, n, guesses, hints, score, dur, md, created, wi in rows:
        key = "ranked" if kind == "ranked" else mode
        d = by.setdefault(key, {"played": 0, "won": 0, "guesses": 0, "best": None, "time": 0.0})
        d["played"] += 1
        d["won"] += won
        d["guesses"] += guesses
        d["time"] += dur
        if won and mode not in ("chrono", "inverse") and (d["best"] is None or guesses < d["best"]):
            d["best"] = guesses
    modes = [{"key": k, "label": "Ranked" if k == "ranked" else MODE_LABELS.get(k, k), **v} for k, v in by.items()]
    modes.sort(key=lambda m: -m["played"])
    recent = [{"kind": r[0], "mode": "Ranked" if r[0] == "ranked" else MODE_LABELS.get(r[1], r[1]), "won": bool(r[2]),
               "place": r[3], "players": r[4], "guesses": r[5], "mmrDelta": r[9], "at": r[10],
               "word": words[r[11]] if r[11] is not None and 0 <= r[11] < len(words) else None} for r in rows[:25]]
    ws = week_start()
    weekly = sum((r[9] or 0) for r in rows if r[0] == "ranked" and r[10] >= ws)
    mmr_hist = [u["mmr"]]
    for r in rows:
        if r[0] == "ranked" and r[9] is not None:
            mmr_hist.append(mmr_hist[-1] - r[9])
            if len(mmr_hist) > 40:
                break
    return {
        "user": {k: u[k] for k in ("id", "name", "mmr", "rankedGames", "rank")},
        "total": {"played": len(rows), "won": sum(r[2] for r in rows), "guesses": sum(r[5] for r in rows),
                  "time": round(sum(r[8] for r in rows))},
        "modes": modes, "recent": recent, "weekly": weekly, "mmrHistory": list(reversed(mmr_hist)),
    }


# ---------------------------------------------------------------- classements
def leaderboard(kind="all", limit=50):
    if kind == "week":
        ws = week_start()
        rows = db.all_("SELECT u.id, u.name, u.mmr, u.ranked_games, SUM(p.mmr_delta), COUNT(*), SUM(p.won) FROM plays p "
                       "JOIN users u ON u.id = p.user_id WHERE p.kind = 'ranked' AND p.created >= ? AND u.banned = 0 "
                       "GROUP BY u.id, u.name, u.mmr, u.ranked_games ORDER BY SUM(p.mmr_delta) DESC, SUM(p.won) DESC LIMIT ?",
                       (ws, limit))
        return {"since": ws, "rows": [{"id": r[0], "name": r[1], "mmr": r[2], "rank": rank_of(r[2], r[3]),
                                       "points": int(r[4] or 0), "games": r[5], "wins": int(r[6] or 0)} for r in rows]}
    rows = db.all_("SELECT id, name, mmr, ranked_games FROM users WHERE ranked_games > 0 AND banned = 0 "
                   "ORDER BY mmr DESC, ranked_games DESC LIMIT ?", (limit,))
    return {"rows": [{"id": r[0], "name": r[1], "mmr": r[2], "rank": rank_of(r[2], r[3]), "games": r[3]} for r in rows]}


# ---------------------------------------------------------------- tableau de bord admin
def admin_dashboard(words, live):
    t = time.time()
    day = 86400
    c = lambda sql, p=(): db.one(sql, p)[0] or 0  # noqa: E731
    out = {
        "live": live,
        "users": {
            "total": c("SELECT COUNT(*) FROM users"),
            "new7": c("SELECT COUNT(*) FROM users WHERE created >= ?", (t - 7 * day,)),
            "active1": c("SELECT COUNT(*) FROM users WHERE last_seen >= ?", (t - day,)),
            "active7": c("SELECT COUNT(*) FROM users WHERE last_seen >= ?", (t - 7 * day,)),
            "banned": c("SELECT COUNT(*) FROM users WHERE banned = 1"),
        },
        "games": {
            "total": c("SELECT COUNT(*) FROM games"),
            "today": c("SELECT COUNT(*) FROM games WHERE created >= ?", (t - day,)),
            "week": c("SELECT COUNT(*) FROM games WHERE created >= ?", (t - 7 * day,)),
            "plays": c("SELECT COUNT(*) FROM plays"),
            "guesses": c("SELECT COALESCE(SUM(n), 0) FROM guess_counts"),
        },
    }
    # visiteurs uniques et parties par jour (14 derniers jours)
    days = [time.strftime("%Y-%m-%d", time.gmtime(t - k * day)) for k in range(13, -1, -1)]
    vis = dict(db.all_("SELECT day, COUNT(*) FROM visits WHERE day >= ? GROUP BY day", (days[0],)))
    start = (int(t) // day - 13) * day
    per_day = defaultdict(lambda: defaultdict(int))
    for created, kind in db.all_("SELECT created, kind FROM games WHERE created >= ?", (start,)):
        per_day[time.strftime("%Y-%m-%d", time.gmtime(created))][kind] += 1
    out["daily"] = [{"day": d, "visitors": vis.get(d, 0), "solo": per_day[d]["solo"], "multi": per_day[d]["multi"],
                     "ranked": per_day[d]["ranked"]} for d in days]
    out["visitorsToday"] = vis.get(days[-1], 0)
    # répartition par mode
    out["modes"] = [{"kind": k, "mode": MODE_LABELS.get(m, m), "n": n} for k, m, n in
                    db.all_("SELECT kind, mode, COUNT(*) FROM games GROUP BY kind, mode ORDER BY COUNT(*) DESC")]
    # mots secrets : les plus joués, les plus durs, les plus faciles (au moins 3 parties)
    w = lambda i: words[i] if i is not None and 0 <= i < len(words) else "?"  # noqa: E731
    stats = db.all_("SELECT word_idx, COUNT(*), AVG(won), AVG(guesses) FROM plays WHERE word_idx IS NOT NULL "
                    "AND mode NOT IN ('chrono', 'inverse') GROUP BY word_idx HAVING COUNT(*) >= 3")
    rows = [{"idx": i, "word": w(i), "plays": n, "winRate": round(float(wr) * 100), "avgGuesses": round(float(ag), 1)}
            for i, n, wr, ag in stats]
    out["wordsPlayed"] = sorted(rows, key=lambda r: -r["plays"])[:15]
    out["wordsHard"] = sorted(rows, key=lambda r: (r["winRate"], -r["avgGuesses"]))[:15]
    out["wordsEasy"] = sorted(rows, key=lambda r: (-r["winRate"], r["avgGuesses"]))[:15]
    out["guessedTop"] = [{"word": w(i), "n": n} for i, n in
                         db.all_("SELECT word_idx, n FROM guess_counts ORDER BY n DESC LIMIT 30")]
    out["bannedWords"] = [{"idx": i, "word": w(i)} for (i,) in db.all_("SELECT word_idx FROM word_bans ORDER BY created DESC")]
    # joueurs
    out["topPlayers"] = [{"id": r[0], "name": r[1], "games": r[2]} for r in db.all_(
        "SELECT u.id, u.name, COUNT(p.id) FROM users u JOIN plays p ON p.user_id = u.id GROUP BY u.id, u.name "
        "ORDER BY COUNT(p.id) DESC LIMIT 10")]
    out["recentUsers"] = admin_users("", 20)
    return out


def admin_users(query, limit=50):
    q = "%" + str(query or "").strip().lower() + "%"
    rows = db.all_("SELECT u.id, u.name, u.email, u.created, u.last_seen, u.mmr, u.ranked_games, u.banned, u.is_admin, "
                   "(SELECT COUNT(*) FROM plays p WHERE p.user_id = u.id) FROM users u "
                   "WHERE u.name_lc LIKE ? OR u.email LIKE ? ORDER BY u.created DESC LIMIT ?", (q, q, limit))
    return [{"id": r[0], "name": r[1], "email": r[2], "created": r[3], "lastSeen": r[4], "mmr": r[5], "rankedGames": r[6],
             "banned": bool(r[7]), "admin": bool(r[8]), "games": r[9]} for r in rows]


def admin_ban(uid, banned):
    row = db.one("SELECT is_admin FROM users WHERE id = ?", (uid,))
    if not row:
        raise AuthError("Joueur introuvable.")
    if row[0]:
        raise AuthError("Impossible de suspendre un admin.")
    db.run("UPDATE users SET banned = ? WHERE id = ?", (int(bool(banned)), uid))
    if banned:
        db.run("DELETE FROM sessions WHERE user_id = ?", (uid,))


def admin_reset_link(uid, site):
    row = db.one("SELECT id FROM users WHERE id = ?", (uid,))
    if not row:
        raise AuthError("Joueur introuvable.")
    token = secrets.token_urlsafe(32)
    db.run("INSERT INTO resets (token_hash, user_id, expires) VALUES (?, ?, ?)", (_th(token), uid, time.time() + 24 * 3600))
    return f"{(SITE_URL or site).rstrip('/')}/?reset={token}"


def banned_words():
    return {r[0] for r in db.all_("SELECT word_idx FROM word_bans")}


def admin_word_ban(idx, banned):
    if banned:
        db.run("INSERT INTO word_bans (word_idx, created) VALUES (?, ?) ON CONFLICT (word_idx) DO NOTHING", (idx, time.time()))
    else:
        db.run("DELETE FROM word_bans WHERE word_idx = ?", (idx,))
