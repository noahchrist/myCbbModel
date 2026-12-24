import gzip
import json
import os
import sqlite3
from datetime import datetime, timezone

from logger import REPO_ROOT  # importing logger loads <repo>/.env

# ==============================================
# Settings
# ==============================================

# Hardcoded once per season (KenPom "y" value and games.season).
SEASON = 2027

# master.db is the app's database; we only read teamsMaster from it.
# Everything we collect goes to collect.db next to it (default <repo>/data/).
DB_PATH = os.environ.get("DB_PATH") or os.path.join(REPO_ROOT, "data", "master.db")

DATA_DIR = os.path.dirname(os.path.abspath(DB_PATH))
COLLECT_DB_PATH = os.environ.get("COLLECT_DB_PATH") or os.path.join(DATA_DIR, "collect.db")
RAW_DIR = os.environ.get("RAW_PAYLOAD_DIR") or os.path.join(DATA_DIR, "raw")

KENPOM_STATS = [
    "adjOffEff", "adjDefEff", "adjTempo", "effFgPct", "defEffFgPct",
    "trnvrPct", "ftRate", "defFtRate", "offRebPct", "defRebPct",
    "effHeight", "expRtg", "benchRtg", "contRtg", "threesPct",
    "ftPct", "blockPct", "stlRate", "nonStlTrnvrRate", "astRate",
    "threesRate", "oppThreesPct", "oppThreesRate",
    "aplOff", "aplDef",  # average possession length, seconds (added 2026-12-18; backfilled from raw payloads)
]

# The Odds API bookmaker keys we pull. With `bookmakers=`, every group of 10 books bills as one
# region, so up to 10 books cost the same as 1 (spreads+totals = 2 credits per pull).
# An 11th book doubles the cost of every pull.
BOOKS = [
    "fanduel", "draftkings", "betmgm", "betrivers", "hardrockbet",
    "betonlineag", "circasports", "lowvig",
]
assert len(BOOKS) <= 10, "more than 10 books doubles the odds pull cost"

# Value columns of one book's line (odds_lines has one row per game, book, pull).
BOOK_FIELDS = [
    ("home_hhPrice", "INTEGER"), ("away_hhPrice", "INTEGER"),
    ("home_spread", "REAL"), ("home_spreadPrice", "INTEGER"),
    ("away_spread", "REAL"), ("away_spreadPrice", "INTEGER"),
    ("over", "REAL"), ("overPrice", "INTEGER"),
    ("under", "REAL"), ("underPrice", "INTEGER"),
]
ODDS_FIELDS = [f for f, _ in BOOK_FIELDS]

# Column prefixes of the old wide odds_snapshots table; also kept as compatibility columns
# (fd_home_spread, dk_over, ...) on the games_current view.
LEGACY_PREFIXES = {"fd": "fanduel", "dk": "draftkings"}


# ==============================================
# Time helpers (everything stored as UTC, "YYYY-MM-DDTHH:MM:SSZ")
# ==============================================

TS_FORMAT = "%Y-%m-%dT%H:%M:%SZ"


def utc_now():
    return datetime.now(timezone.utc).replace(microsecond=0)


def fmt_ts(dt):
    return dt.astimezone(timezone.utc).strftime(TS_FORMAT)


def parse_ts(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


# ==============================================
# Schema
# ==============================================

def _tables_sql():
    stat_cols = ",\n    ".join(f"{s} REAL" for s in KENPOM_STATS)
    line_cols = ",\n    ".join(f"{f} {t}" for f, t in BOOK_FIELDS)
    return f"""
CREATE TABLE IF NOT EXISTS kenpom_raw (
    season INTEGER NOT NULL,
    snapshot_date TEXT NOT NULL,
    kpid INTEGER NOT NULL,
    loaded_at TEXT NOT NULL,
    team TEXT,
    data_through TEXT,
    {stat_cols},
    PRIMARY KEY (season, snapshot_date, kpid)
);

CREATE TABLE IF NOT EXISTS kenpom_norm (
    season INTEGER NOT NULL,
    snapshot_date TEXT NOT NULL,
    kpid INTEGER NOT NULL,
    loaded_at TEXT NOT NULL,
    team TEXT,
    data_through TEXT,
    {stat_cols},
    PRIMARY KEY (season, snapshot_date, kpid)
);

CREATE TABLE IF NOT EXISTS games (
    game_id TEXT PRIMARY KEY,
    season INTEGER NOT NULL,
    commence_time_utc TEXT NOT NULL,
    game_date_et TEXT NOT NULL,
    home_team TEXT,
    away_team TEXT,
    home_kpid INTEGER,
    away_kpid INTEGER,
    is_completed INTEGER NOT NULL DEFAULT 0,
    home_score INTEGER,
    away_score INTEGER,
    pt_diff INTEGER,
    pt_total INTEGER,
    first_seen_at TEXT NOT NULL,
    scored_at TEXT,
    site TEXT,
    kp_game_id INTEGER
);
CREATE INDEX IF NOT EXISTS idx_games_date ON games (game_date_et);

-- KenPom fanmatch: every D1 game on a date, with KenPom's location and its pre-game prediction.
-- location is KenPom's word for its `home` team: 'Home', 'Semi-Home' (e.g. playing in its own
-- city at a neutral arena) or 'Neutral'. A re-pull of a date replaces that date's rows.
CREATE TABLE IF NOT EXISTS kenpom_fanmatch (
    season INTEGER NOT NULL,
    game_date TEXT NOT NULL,
    kp_game_id INTEGER NOT NULL,
    loaded_at TEXT NOT NULL,
    home TEXT,
    visitor TEXT,
    home_kpid INTEGER,
    visitor_kpid INTEGER,
    location TEXT,
    home_rank INTEGER,
    visitor_rank INTEGER,
    home_pred REAL,
    visitor_pred REAL,
    home_wp REAL,
    pred_tempo REAL,
    thrill_score REAL,
    PRIMARY KEY (season, game_date, kp_game_id)
);

-- One row per date pulled from fanmatch (also dates with no games), so a backfill can resume.
CREATE TABLE IF NOT EXISTS kenpom_fanmatch_pulls (
    game_date TEXT PRIMARY KEY,
    pulled_at TEXT NOT NULL,
    n_games INTEGER NOT NULL
);

-- ESPN's public scoreboard per date (14_espn_schedule.py): the schedule days ahead, with ESPN's
-- home team and neutral-site flag; used to set games.site before KenPom fanmatch has the date.
-- A re-pull of a date replaces that date's rows.
CREATE TABLE IF NOT EXISTS espn_schedule (
    espn_id TEXT PRIMARY KEY,
    game_date TEXT NOT NULL,
    start_utc TEXT,
    home TEXT,
    away TEXT,
    home_kpid INTEGER,
    away_kpid INTEGER,
    neutral INTEGER,
    venue TEXT,
    city TEXT,
    state TEXT,
    status TEXT,
    loaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_espn_schedule_start ON espn_schedule (start_utc);
-- One row per game, book and pull; change-only per (game, book). An all-null row means the
-- book took the game off the board before tip. last_update = the book's own quote time.
CREATE TABLE IF NOT EXISTS odds_lines (
    game_id TEXT NOT NULL,
    book TEXT NOT NULL,
    pulled_at TEXT NOT NULL,
    {line_cols},
    last_update TEXT,
    PRIMARY KEY (game_id, book, pulled_at)
);

-- AP Top 25 ('ap') and Coaches Poll ('usa') from ESPN, one row per ranked or vote-receiving team
-- per weekly poll (rank NULL = receiving votes). season_type 2 = regular season, 3 = postseason.
CREATE TABLE IF NOT EXISTS polls (
    season INTEGER NOT NULL,
    season_type INTEGER NOT NULL,
    week INTEGER NOT NULL,
    poll TEXT NOT NULL,
    espn_id TEXT NOT NULL,
    week_label TEXT,
    poll_date TEXT,
    last_updated TEXT,
    kpid INTEGER,
    team TEXT,
    rank INTEGER,
    previous_rank INTEGER,
    points REAL,
    first_place_votes INTEGER,
    record TEXT,
    loaded_at TEXT NOT NULL,
    PRIMARY KEY (season, season_type, week, poll, espn_id)
);
CREATE INDEX IF NOT EXISTS idx_polls_kpid ON polls (kpid, poll_date);

CREATE TABLE IF NOT EXISTS etl_runs (
    run_id INTEGER PRIMARY KEY AUTOINCREMENT,
    script TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL,
    rows_written INTEGER,
    detail TEXT,
    error TEXT
);
"""


def _views_sql():
    """One statement per item (run with execute, inside the schema transaction)."""
    has_line = "(x.home_spread IS NOT NULL OR x.over IS NOT NULL OR x.home_hhPrice IS NOT NULL)"
    compat = ",\n       ".join(
        f"MAX(CASE WHEN o.book = '{book}' THEN o.{f} END) AS {p}_{f}"
        for p, book in LEGACY_PREFIXES.items() for f in ODDS_FIELDS
    )
    return [
        "DROP VIEW IF EXISTS games_current",
        "DROP VIEW IF EXISTS odds_closing",
        "DROP VIEW IF EXISTS odds_current",
        # Latest row per (game, book).
        """
CREATE VIEW odds_current AS
SELECT o.*
FROM odds_lines o
WHERE o.pulled_at = (SELECT MAX(x.pulled_at) FROM odds_lines x
                     WHERE x.game_id = o.game_id AND x.book = o.book)""",
        # Closing line per (game, book) = the book's latest row that has a line, once the game has
        # tipped. Live quotes are dropped at ingest, but a tip time can move earlier afterwards, so
        # a row pulled after tip also needs a last_update at or before it.
        f"""
CREATE VIEW odds_closing AS
SELECT g.commence_time_utc, o.*
FROM games g
JOIN odds_lines o ON o.game_id = g.game_id
WHERE g.commence_time_utc <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
  AND o.pulled_at = (SELECT MAX(x.pulled_at) FROM odds_lines x
                     WHERE x.game_id = o.game_id AND x.book = o.book AND {has_line}
                       AND (x.pulled_at < g.commence_time_utc OR x.last_update <= g.commence_time_utc))""",
        # One row per game: latest consensus across books, plus FanDuel/DraftKings columns under
        # the old names (fd_home_spread, dk_over, ...) the app used on games2026.
        f"""
CREATE VIEW games_current AS
SELECT g.game_id, g.season, g.commence_time_utc, g.game_date_et AS game_date,
       g.is_completed, g.home_kpid, g.away_kpid, g.home_team, g.away_team,
       g.home_score, g.away_score, g.pt_diff, g.pt_total, g.site,
       MAX(o.pulled_at) AS load_datetime,
       COUNT(o.home_spread) AS n_books_spread, AVG(o.home_spread) AS avg_home_spread,
       COUNT(o.over) AS n_books_total, AVG(o.over) AS avg_total,
       {compat}
FROM games g
LEFT JOIN odds_current o ON o.game_id = g.game_id
GROUP BY g.game_id""",
    ]


# ==============================================
# Odds lines (shared by ingest and the one-time migration)
# ==============================================

_LINE_COLS = ["game_id", "book", "pulled_at"] + ODDS_FIELDS + ["last_update"]
_INSERT_LINE = (
    f"INSERT OR IGNORE INTO odds_lines ({','.join(_LINE_COLS)}) "
    f"VALUES ({','.join('?' * len(_LINE_COLS))})"
)


def latest_book_line(conn, game_id, book):
    """The book's latest stored values for the game (tuple in ODDS_FIELDS order), or None."""
    return conn.execute(
        f"SELECT {','.join(ODDS_FIELDS)} FROM odds_lines WHERE game_id = ? AND book = ? "
        "ORDER BY pulled_at DESC LIMIT 1", (game_id, book)).fetchone()


def write_book_line(conn, game_id, book, pulled_at, values, last_update, prev):
    """Store one book's line if it changed. Returns True if a row was written.

    values / prev: tuples in ODDS_FIELDS order (prev = latest stored, or None).
    Change-only: nothing is written when values equal prev. A book that has never had a line
    for the game gets no all-null row; one that had a line and now has none gets a single
    all-null row (off the board).
    """
    values = tuple(values)
    if prev is None:
        if all(v is None for v in values):
            return False
    elif values == tuple(prev):
        return False
    conn.execute(_INSERT_LINE, (game_id, book, pulled_at, *values, last_update))
    return True


def _migrate_wide_odds(conn):
    """Move the old wide odds_snapshots (fd_* / dk_* columns) into odds_lines, once.

    Runs inside the schema transaction. Afterwards odds_snapshots is renamed to
    odds_snapshots_legacy (kept, not dropped). Returns rows written, or None if there was
    nothing to migrate.
    """
    if not conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'odds_snapshots'").fetchone():
        return None
    select = ["game_id", "pulled_at"]
    for p in LEGACY_PREFIXES:
        select += [f"{p}_{f}" for f in ODDS_FIELDS] + [f"{p}_last_update"]
    rows = conn.execute(
        f"SELECT {','.join(select)} FROM odds_snapshots ORDER BY game_id, pulled_at").fetchall()

    n, latest, written = len(ODDS_FIELDS), {}, 0
    for row in rows:
        game_id, pulled_at = row[0], row[1]
        for i, book in enumerate(LEGACY_PREFIXES.values()):
            chunk = row[2 + i * (n + 1): 2 + (i + 1) * (n + 1)]
            values, last_update = tuple(chunk[:n]), chunk[n]
            key = (game_id, book)
            if key not in latest:
                latest[key] = latest_book_line(conn, game_id, book)
            if write_book_line(conn, game_id, book, pulled_at, values, last_update, latest[key]):
                latest[key] = values
                written += 1

    if conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' "
                    "AND name = 'odds_snapshots_legacy'").fetchone():
        # A leftover old-code run recreated odds_snapshots after the first migration.
        conn.execute("INSERT OR IGNORE INTO odds_snapshots_legacy SELECT * FROM odds_snapshots")
        conn.execute("DROP TABLE odds_snapshots")
    else:
        conn.execute("ALTER TABLE odds_snapshots RENAME TO odds_snapshots_legacy")
    return written


# Columns added to games after it was first created (site + kp_game_id: 2026-12-18, fanmatch;
# site_source: 2026-12-22, 'espn' or 'kenpom', NULL on rows set before then = fanmatch).
GAMES_ADDED_COLUMNS = [("site", "TEXT"), ("kp_game_id", "INTEGER"), ("site_source", "TEXT")]


def _add_kenpom_columns(conn):
    """CREATE TABLE IF NOT EXISTS never adds columns: add any KENPOM_STATS column an older table
    lacks, and any GAMES_ADDED_COLUMNS column an older games table lacks. Returns the columns added."""
    added = []
    for table in ("kenpom_raw", "kenpom_norm"):
        have = {r[1] for r in conn.execute(f"PRAGMA table_info({table})")}
        for col in KENPOM_STATS:
            if col not in have:
                conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} REAL")
                added.append(f"{table}.{col}")
    have = {r[1] for r in conn.execute("PRAGMA table_info(games)")}
    for col, typ in GAMES_ADDED_COLUMNS:
        if col not in have:
            conn.execute(f"ALTER TABLE games ADD COLUMN {col} {typ}")
            added.append(f"games.{col}")
    return added


def connect_collect(log=None):
    """Open collect.db in WAL mode, creating tables/views and migrating old data if needed."""
    os.makedirs(os.path.dirname(COLLECT_DB_PATH), exist_ok=True)
    conn = sqlite3.connect(COLLECT_DB_PATH, timeout=30)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=30000")
    # Everything in one BEGIN IMMEDIATE transaction (waits on busy_timeout): jobs that start in
    # the same second would otherwise race on DROP VIEW / CREATE VIEW and on the migration.
    # executescript leaves the transaction open; the statements after it run inside it.
    conn.executescript("BEGIN IMMEDIATE;\n" + _tables_sql())
    try:
        # Views first: renaming odds_snapshots would otherwise rewrite the old views.
        for stmt in _views_sql()[:3]:
            conn.execute(stmt)
        migrated = _migrate_wide_odds(conn)
        added = _add_kenpom_columns(conn)
        for stmt in _views_sql()[3:]:
            conn.execute(stmt)
        conn.commit()
    except Exception:
        conn.rollback()
        conn.close()
        raise
    if added and log is not None:
        log.info(f"Added columns: {', '.join(added)}")
    if migrated is not None and log is not None:
        log.info(f"Migrated odds_snapshots -> odds_lines: {migrated} rows; "
                 "old table kept as odds_snapshots_legacy")
    return conn


def load_theodds_name_map():
    """theoddsTeamName -> kpid, read from master.db's teamsMaster (read-only)."""
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    try:
        rows = conn.execute(
            "SELECT theoddsTeamName, kpid FROM teamsMaster WHERE theoddsTeamName IS NOT NULL"
        ).fetchall()
    finally:
        conn.close()
    return dict(rows)


# ==============================================
# Raw payload archive
# ==============================================

def save_payload(kind, obj, when):
    """Write obj as gzipped JSON under RAW_DIR/<kind>/<YYYY-MM>/ and return the path."""
    folder = os.path.join(RAW_DIR, kind, when.strftime("%Y-%m"))
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, f"{kind}_{when.strftime('%Y%m%dT%H%M%SZ')}.json.gz")
    tmp = path + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        json.dump(obj, f)
    os.replace(tmp, path)
    return path


def load_payload(path):
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rt", encoding="utf-8") as f:
        return json.load(f)


# ==============================================
# Run log (etl_runs) — a failed run is recorded and re-raised
# ==============================================

class RunLog:
    def __init__(self, conn, script, log):
        self.conn = conn
        self.script = script
        self.log = log
        self.rows_written = 0
        self.detail = {}

    def __enter__(self):
        # The lock in run_daily.sh means any earlier 'running' row for this script was killed.
        self.conn.execute(
            "UPDATE etl_runs SET status = 'abandoned' WHERE script = ? AND status = 'running'",
            (self.script,),
        )
        cur = self.conn.execute(
            "INSERT INTO etl_runs (script, started_at, status) VALUES (?, ?, 'running')",
            (self.script, fmt_ts(utc_now())),
        )
        self.run_id = cur.lastrowid
        self.conn.commit()
        return self

    def __exit__(self, exc_type, exc, tb):
        if exc_type is not None:
            self.conn.rollback()
            self.log.error(f"{self.script} failed", exc_info=(exc_type, exc, tb))
            exc._etl_logged = True
        self.conn.execute(
            "UPDATE etl_runs SET finished_at = ?, status = ?, rows_written = ?, detail = ?, error = ? "
            "WHERE run_id = ?",
            (
                fmt_ts(utc_now()),
                "failed" if exc_type else "ok",
                self.rows_written,
                json.dumps(self.detail),
                repr(exc) if exc_type else None,
                self.run_id,
            ),
        )
        self.conn.commit()
        return False  # re-raise so the script exits non-zero
