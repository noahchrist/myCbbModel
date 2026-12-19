"""Fit the three base models and the calibration slope k (per base and bet type).

  venv/bin/python -m app.engine.calibrate        (from backend/; after scripts/build_training.py)

k is fit by maximum likelihood on out-of-sample predictions: P(side covers) = Phi(k * edge).
  - last season: leave-one-month-out (fit without the month, predict it), against FanDuel's
    morning lines;
  - this season from BACKFILL_START: the base fit (never trained on this season), against the
    consensus morning line.
k_use = max(k - 1 standard error, 0): the conservative slope picks use. edge_cap = the 99th
percentile |edge| in that data: probabilities stop growing past it (sliders can push a model far
from the line, and there is no evidence of skill at edges the base models never produce). A market where the model
has no demonstrable skill gets k_use ~ 0 and so produces no +EV picks.
"""
import json
import math
import warnings

import numpy as np
import pandas as pd
from scipy.optimize import minimize_scalar
from scipy.stats import norm

from . import model, training
from .common import BACKFILL_START, BASES, SEASON, TRAIN_SOURCES, master, utc_now
from .store import ensure_schema

warnings.filterwarnings("ignore", category=FutureWarning)


def oos_predictions(train, cur, base):
    """Out-of-sample (margin, total) for last season (by month) and this season."""
    parts = []
    recent = train[train.source == "kp2026"]
    months = recent.date.str[:7]
    for mth in sorted(months.unique()):
        hold = recent[months == mth]
        fit = model.fit(train.drop(index=hold.index), base)
        comp = model.components(fit, hold)
        parts.append(hold.assign(p_margin=comp["spread"]["value"], p_total=comp["total"]["value"], src="kp2026"))
    fit = model.fit(train, base)
    comp = model.components(fit, cur)
    parts.append(cur.assign(p_margin=comp["spread"]["value"], p_total=comp["total"]["value"], src="kp2027"))
    return pd.concat(parts), fit


def edges(df, kind):
    if kind == "spread":
        d = df[df.line_spread.notna()]
        e = d.p_margin + d.line_spread
        r = d.pt_diff + d.line_spread
    else:
        d = df[df.line_total.notna()]
        e = d.p_total - d.line_total
        r = d.pt_total - d.line_total
    keep = (r != 0).values
    return e.values[keep], (r.values[keep] > 0), d[keep]


def fit_k(e, y):
    def nll(k):
        p = norm.cdf(k * e).clip(1e-9, 1 - 1e-9)
        return -np.sum(np.where(y, np.log(p), np.log(1 - p)))
    k = minimize_scalar(nll, bounds=(-0.2, 0.3), method="bounded").x
    h = 1e-4
    info = (nll(k + h) - 2 * nll(k) + nll(k - h)) / h ** 2
    se = 1 / math.sqrt(info) if info > 0 else float("inf")
    return k, se


def roi_table(e, y, k):
    p = norm.cdf(k * np.abs(e))
    ev = p * (1 + 100 / 110) - 1
    win = np.sign(e) == np.where(y, 1, -1)
    roi = np.where(win, 100 / 110, -1.0)
    lines = []
    for lo, hi in ((-1, 0.0), (0.0, 0.02), (0.02, 0.05), (0.05, 1)):
        s = (ev > lo) & (ev <= hi)
        if s.sum():
            lines.append(f"      EV ({lo:+.0%},{hi:+.0%}]: n={s.sum():5d} predicted {ev[s].mean():+.1%} "
                         f"realized ROI at -110 {roi[s].mean():+.1%}")
    return "\n".join(lines)


def main():
    ensure_schema()
    conn = master()
    train = training.load(conn, TRAIN_SOURCES).reset_index(drop=True)
    cur = training.load(conn, [f"kp{SEASON}"])
    cur = cur[cur.date >= BACKFILL_START].reset_index(drop=True)
    now = utc_now()
    for base in BASES:
        oos, fit = oos_predictions(train, cur, base)
        conn.execute("INSERT OR REPLACE INTO base_models VALUES (?, ?, ?)", (base, json.dumps(fit), now))
        print(f"\n== {base}: trained on {fit['n_train']} games; home court {fit['spread']['coef']['site']:.2f} pts")
        for kind in ("spread", "total"):
            e, y, _ = edges(oos, kind)
            k, se = fit_k(e, y)
            k_use = max(k - se, 0.0)
            cap = float(np.percentile(np.abs(e), 99))
            conn.execute("INSERT OR REPLACE INTO model_calibration VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                         (base, kind, k, se, k_use, cap, len(e), now))
            for src in ("kp2026", "kp2027"):
                es, ys, _ = edges(oos[oos.src == src], kind)
                ks, ses = fit_k(es, ys)
                print(f"   {kind:6} {src}: n={len(es):5d} k={ks:.4f} (se {ses:.4f})  "
                      f"side hit {np.mean(np.sign(es) == np.where(ys, 1, -1)):.3f}")
            print(f"   {kind:6} pooled: k={k:.4f} se={se:.4f} -> k_use {k_use:.4f}, edge cap {cap:.1f}  "
                  f"(edge 3 pts -> P {norm.cdf(k_use * 3):.3f})")
            es, ys, _ = edges(oos[oos.src == "kp2027"], kind)
            print(roi_table(es, ys, k_use))
    conn.commit()
    conn.close()


if __name__ == "__main__":
    main()
