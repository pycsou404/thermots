"""Thermots — base de données (comptes, parties, statistiques).

- En ligne : PostgreSQL (Neon) via la variable d'environnement DATABASE_URL (paquet psycopg).
- En local, sans DATABASE_URL : un fichier SQLite dans data/thermots.db (rien à installer).

Les requêtes s'écrivent avec des « ? » ; ils sont convertis en « %s » pour PostgreSQL.
Les écritures non urgentes (parties, mots proposés) passent par une file traitée en arrière-plan
pour ne jamais ralentir le jeu.
"""
import os
import queue
import sqlite3
import sys
import threading
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = os.environ.get("DATABASE_URL", "").strip()
PG = URL.startswith(("postgres://", "postgresql://"))

if PG:
    import psycopg

ID = "BIGSERIAL PRIMARY KEY" if PG else "INTEGER PRIMARY KEY AUTOINCREMENT"
SCHEMA = [
    f"""CREATE TABLE IF NOT EXISTS users (
        id {ID},
        email TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        name_lc TEXT NOT NULL UNIQUE,
        pw_hash TEXT NOT NULL,
        created DOUBLE PRECISION NOT NULL,
        last_seen DOUBLE PRECISION NOT NULL,
        is_admin INTEGER NOT NULL DEFAULT 0,
        banned INTEGER NOT NULL DEFAULT 0,
        mmr INTEGER NOT NULL DEFAULT 1000,
        ranked_games INTEGER NOT NULL DEFAULT 0
    )""",
    """CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        created DOUBLE PRECISION NOT NULL,
        expires DOUBLE PRECISION NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS resets (
        token_hash TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        expires DOUBLE PRECISION NOT NULL
    )""",
    # une ligne par partie
    f"""CREATE TABLE IF NOT EXISTS games (
        id {ID},
        kind TEXT NOT NULL,
        mode TEXT NOT NULL,
        word_idx INTEGER,
        n_players INTEGER NOT NULL,
        duration DOUBLE PRECISION NOT NULL,
        created DOUBLE PRECISION NOT NULL
    )""",
    # une ligne par joueur et par partie (joueurs sans compte compris : user_id vide)
    f"""CREATE TABLE IF NOT EXISTS plays (
        id {ID},
        game_id BIGINT NOT NULL,
        user_id BIGINT,
        kind TEXT NOT NULL,
        mode TEXT NOT NULL,
        word_idx INTEGER,
        won INTEGER NOT NULL,
        place INTEGER NOT NULL,
        n_players INTEGER NOT NULL,
        guesses INTEGER NOT NULL,
        hints INTEGER NOT NULL,
        score DOUBLE PRECISION NOT NULL,
        duration DOUBLE PRECISION NOT NULL,
        mmr_before INTEGER,
        mmr_delta INTEGER,
        created DOUBLE PRECISION NOT NULL
    )""",
    "CREATE INDEX IF NOT EXISTS plays_user ON plays (user_id, created)",
    "CREATE INDEX IF NOT EXISTS plays_created ON plays (created)",
    "CREATE INDEX IF NOT EXISTS games_created ON games (created)",
    # nombre de fois où chaque mot a été proposé
    """CREATE TABLE IF NOT EXISTS guess_counts (
        word_idx INTEGER PRIMARY KEY,
        n BIGINT NOT NULL
    )""",
    # visiteurs uniques par jour (identifiant aléatoire du navigateur, pas de donnée personnelle)
    """CREATE TABLE IF NOT EXISTS visits (
        day TEXT NOT NULL,
        vid TEXT NOT NULL,
        PRIMARY KEY (day, vid)
    )""",
    # mots retirés par l'admin (ne sortent plus comme mot secret)
    """CREATE TABLE IF NOT EXISTS word_bans (
        word_idx INTEGER PRIMARY KEY,
        created DOUBLE PRECISION NOT NULL
    )""",
]

_lock = threading.RLock()
_conn = None


def _connect():
    global _conn
    if PG:
        _conn = psycopg.connect(URL, autocommit=True, connect_timeout=15)
    else:
        path = os.environ.get("THERMOTS_DB") or os.path.join(ROOT, "data", "thermots.db")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        _conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        _conn.execute("PRAGMA journal_mode=WAL")


def _sql(s):
    return s.replace("?", "%s") if PG else s


def run(sql, params=(), fetch=None):
    """Exécute une requête. fetch : None, 'one' ou 'all'. Reconnexion automatique (Neon coupe les connexions inactives)."""
    with _lock:
        for attempt in (1, 2):
            try:
                if _conn is None:
                    _connect()
                cur = _conn.execute(_sql(sql), tuple(params))
                if fetch == "one":
                    return cur.fetchone()
                if fetch == "all":
                    return cur.fetchall()
                return cur
            except Exception as e:  # connexion perdue : on réessaie une fois
                if attempt == 2 or not _is_conn_error(e):
                    raise
                _reset()


def _is_conn_error(e):
    if PG:
        return isinstance(e, (psycopg.OperationalError, psycopg.InterfaceError))
    return False


def _reset():
    global _conn
    try:
        if _conn is not None:
            _conn.close()
    except Exception:
        pass
    _conn = None


def one(sql, params=()):
    return run(sql, params, "one")


def all_(sql, params=()):
    return run(sql, params, "all")


def insert(sql, params=()):
    """INSERT qui renvoie l'identifiant créé."""
    if PG:
        return run(sql + " RETURNING id", params, "one")[0]
    return run(sql, params).lastrowid


# ---------------------------------------------------------------- écritures en arrière-plan
_jobs = queue.Queue()


def later(fn, *args):
    _jobs.put((fn, args))


def _worker():
    while True:
        fn, args = _jobs.get()
        try:
            fn(*args)
        except Exception as e:
            sys.stderr.write(f"[db] écriture ratée : {e!r}\n")


def init():
    for s in SCHEMA:
        run(s)
    # colonnes ajoutées après coup (comptes Twitch) : sans effet si elles existent déjà
    for col in ("twitch_id", "twitch_login", "avatar"):
        try:
            run(f"ALTER TABLE users ADD COLUMN {'IF NOT EXISTS ' if PG else ''}{col} TEXT")
        except Exception as e:
            if "duplicate column" not in str(e).lower():
                raise
    run("CREATE UNIQUE INDEX IF NOT EXISTS users_twitch ON users (twitch_id)")
    threading.Thread(target=_worker, daemon=True).start()
    where = "PostgreSQL" if PG else "SQLite (local)"
    print(f"Base de données : {where}", flush=True)


def now():
    return time.time()
