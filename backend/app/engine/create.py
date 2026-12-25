"""Create a model: validate settings, draw a seed, fit on the base's mix (random 80%), store."""
import json
import secrets

import numpy as np
import pandas as pd

from . import model
from .common import BASES, CAT_KEYS, RECENT_SOURCE, RISK, STATS, default_settings, utc_now

# the columns model.fit reads
_FIT_COLS = ["site", "pt_diff", "pt_total", "lg_total"] + [f"{t}_{c}" for t in "ha" for c in STATS]


def train_rows(mconn, base):
    """The train_games rows a base trains on, with only the columns model.fit reads. Filled straight into one
    float array in chunks and not cached: this runs inside the API on a 1 GB server (pandas.read_sql over
    every source and column peaked near 500 MB above the idle API; this takes about 130, for the same fit)."""
    hist = BASES[base]["history"]
    sources = [RECENT_SOURCE] + ([hist] if hist and BASES[base]["share"] < 1.0 else [])
    where = f"FROM train_games WHERE source IN ({','.join('?' * len(sources))})"
    n = mconn.execute(f"SELECT count(*) {where}", sources).fetchone()[0]
    X, src, i = np.empty((n, len(_FIT_COLS))), [], 0
    cur = mconn.execute(f"SELECT source, {', '.join(_FIT_COLS)} {where}", sources)
    while rows := cur.fetchmany(2000):
        X[i:i + len(rows)] = np.array([tuple(r)[1:] for r in rows], dtype=float)
        src += [r[0] for r in rows]
        i += len(rows)
    df = pd.DataFrame(X, columns=_FIT_COLS)
    df["source"] = pd.Categorical(src)
    return df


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
    if not isinstance(raw.get("risk", "moderate"), str) or raw.get("risk", "moderate") not in RISK:
        raise ValueError(f"risk must be one of {', '.join(RISK)}")
    s["risk"] = raw.get("risk", "moderate")
    return s


def create(mconn, user_id, name, base, settings, is_demo=False, seed=None):
    if base not in BASES:
        raise ValueError(f"base must be one of {', '.join(BASES)}")
    settings = clean_settings(settings)
    seed = seed if seed is not None else secrets.randbelow(2 ** 31)
    coefs = model.fit(train_rows(mconn, base), base, seed)
    cur = mconn.execute(
        """INSERT INTO models (user_id, name, base, seed, settings, coefs, created_at, status, is_demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)""",
        (user_id, name, base, seed, json.dumps(settings), json.dumps(coefs), utc_now(), int(is_demo)))
    mconn.commit()
    return cur.lastrowid
