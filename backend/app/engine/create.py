"""Create a model: validate settings, draw a seed, fit on the base's mix (random 80%), store."""
import json
import secrets

from . import model, training
from .common import BASES, CAT_KEYS, RISK, TRAIN_SOURCES, default_settings, utc_now

_TRAIN = {"key": None, "df": None}


def train_rows(mconn):
    """train_games history + last season, cached per process until the table is rebuilt."""
    key = mconn.execute("SELECT count(*), max(built_at) FROM train_games WHERE source IN (?, ?)",
                        TRAIN_SOURCES).fetchone()
    key = tuple(key)
    if _TRAIN["key"] != key:
        _TRAIN["df"] = training.load(mconn, TRAIN_SOURCES).reset_index(drop=True)
        _TRAIN["key"] = key
    return _TRAIN["df"]


def clean_settings(raw):
    """Validated settings dict, or ValueError with a message for the user."""
    s = default_settings()
    raw = raw or {}
    sliders = raw.get("sliders") or {}
    for c in CAT_KEYS:
        v = sliders.get(c, 5)
        if not isinstance(v, (int, float)) or not 0 <= v <= 10:
            raise ValueError(f"slider {c} must be 0-10")
        s["sliders"][c] = int(round(v))
    t = raw.get("trust", 5)
    if not isinstance(t, (int, float)) or not 0 <= t <= 10:
        raise ValueError("market trust must be 0-10")
    s["trust"] = int(round(t))
    if raw.get("bet_types", "both") not in ("both", "spreads", "totals"):
        raise ValueError("bet_types must be both, spreads or totals")
    s["bet_types"] = raw.get("bet_types", "both")
    if raw.get("risk", "moderate") not in RISK:
        raise ValueError(f"risk must be one of {', '.join(RISK)}")
    s["risk"] = raw.get("risk", "moderate")
    return s


def create(mconn, user_id, name, base, settings, is_demo=False, seed=None):
    if base not in BASES:
        raise ValueError(f"base must be one of {', '.join(BASES)}")
    settings = clean_settings(settings)
    seed = seed if seed is not None else secrets.randbelow(2 ** 31)
    coefs = model.fit(train_rows(mconn), base, seed)
    cur = mconn.execute(
        """INSERT INTO models (user_id, name, base, seed, settings, coefs, created_at, status, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)""",
        (user_id, name, base, seed, json.dumps(settings), json.dumps(coefs), utc_now(), int(is_demo)))
    mconn.commit()
    return cur.lastrowid
