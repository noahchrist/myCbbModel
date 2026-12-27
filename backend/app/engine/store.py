"""master.db tables of the model engine. Idempotent; run at API startup and by the jobs.

Legacy tables (modelDetailsMM, modelPredictionsMM, modelFits files) are left untouched.
"""
import json

from .common import master
from .training import schema_sql as train_schema

SCHEMA = [
    train_schema(),
    """CREATE TABLE IF NOT EXISTS models (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        base TEXT NOT NULL,
        seed INTEGER NOT NULL,
        settings TEXT NOT NULL,          -- JSON: sliders, trust, risk (every model bets spreads + totals)
        coefs TEXT NOT NULL,             -- JSON: spread / total fits (model.fit)
        created_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',   -- active | deleted
        is_demo INTEGER NOT NULL DEFAULT 0,
        community INTEGER NOT NULL DEFAULT 1)""",   # 0 = left out of Community Picks (still counts in All Models)
    "CREATE INDEX IF NOT EXISTS models_user ON models (user_id, status)",
    """CREATE TABLE IF NOT EXISTS model_picks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        model_id INTEGER NOT NULL,
        game_id TEXT NOT NULL,           -- collect.db games.game_id
        pick_day TEXT NOT NULL,          -- US Central day
        created_at TEXT NOT NULL,
        source TEXT NOT NULL,            -- live | backfill
        commence_time TEXT, home_team TEXT, away_team TEXT,
        bet_type TEXT NOT NULL,          -- spread | total
        side TEXT NOT NULL,              -- home | away | over | under (collect.db orientation)
        line REAL NOT NULL,              -- spread from the side's point of view; total line
        price INTEGER NOT NULL,
        market_prob REAL, model_value REAL, model_prob REAL, edge REAL, ev REAL, stake REAL,
        explain TEXT,                    -- JSON list of categories
        close_line REAL, close_price INTEGER, clv_pts REAL, clv_prob REAL,
        home_score INTEGER, away_score INTEGER,
        result TEXT,                     -- win | loss | push | void (no final score)
        units REAL, graded_at TEXT,
        UNIQUE (model_id, game_id, bet_type))""",
    "CREATE INDEX IF NOT EXISTS model_picks_day ON model_picks (pick_day)",
    "CREATE INDEX IF NOT EXISTS model_picks_open ON model_picks (graded_at)",
    """CREATE TABLE IF NOT EXISTS model_runs (
        model_id INTEGER NOT NULL, pick_day TEXT NOT NULL, ran_at TEXT NOT NULL,
        n_games INTEGER, n_picks INTEGER, PRIMARY KEY (model_id, pick_day))""",
    """CREATE TABLE IF NOT EXISTS model_evals (
        model_id INTEGER NOT NULL, pick_day TEXT NOT NULL, game_id TEXT NOT NULL, bet_type TEXT NOT NULL,
        p_first REAL NOT NULL,           -- the model's P(home covers) for spreads, P(over) for totals
        PRIMARY KEY (model_id, game_id, bet_type))""",
    "CREATE INDEX IF NOT EXISTS model_evals_day ON model_evals (pick_day)",
    """CREATE TABLE IF NOT EXISTS base_models (
        base TEXT PRIMARY KEY, coefs TEXT NOT NULL, fitted_at TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS model_calibration (
        base TEXT NOT NULL, bet_type TEXT NOT NULL, k REAL NOT NULL, k_se REAL NOT NULL,
        k_use REAL NOT NULL, edge_cap REAL NOT NULL, n INTEGER NOT NULL, fitted_at TEXT NOT NULL,
        PRIMARY KEY (base, bet_type))""",
]


def ensure_schema():
    conn = master()
    try:
        if conn.execute("PRAGMA journal_mode").fetchone()[0] != "wal":
            conn.execute("PRAGMA journal_mode=WAL")   # cron writes must not block API reads
        for s in SCHEMA:
            conn.execute(s)
        if "community" not in {r[1] for r in conn.execute("PRAGMA table_info(models)")}:
            conn.execute("ALTER TABLE models ADD COLUMN community INTEGER NOT NULL DEFAULT 1")
            # once, with the new column: The Overload's history predates the site's launch, so it isn't the community's
            conn.execute("UPDATE models SET community = 0 WHERE name = 'The Overload'")
        conn.commit()
    finally:
        conn.close()


def calibration(conn, base):
    """{"spread": k_use, "total": k_use, "spread_cap": pts, "total_cap": pts} for a base.
    k 0 when not calibrated (-> no picks). The cap is the largest edge (99th percentile of the
    calibration data) the probability may use: beyond it there is no evidence of more skill."""
    k = {"spread": 0.0, "total": 0.0, "spread_cap": 0.0, "total_cap": 0.0}
    for bt, ku, cap in conn.execute("SELECT bet_type, k_use, edge_cap FROM model_calibration WHERE base = ?", (base,)):
        k[bt], k[f"{bt}_cap"] = ku, cap
    return k


def base_coefs(conn, base):
    r = conn.execute("SELECT coefs FROM base_models WHERE base = ?", (base,)).fetchone()
    return json.loads(r[0]) if r else None
