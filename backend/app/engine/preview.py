"""Fast backtest of builder settings on this season's games (BACKFILL_START to date).

Uses the base model (no seed) and the morning lines / prices / closes stored in train_games, so
it is an approximation of what a created model will show after its backfill (same sliders, trust
and risk; the seed moves predictions a few tenths of a point). Vectorised: ~ms per call.
"""
import numpy as np
import pandas as pd
from scipy.special import ndtr

from . import model, training
from .common import BACKFILL_START, BANKROLL, CATEGORIES, MAX_STAKE, RISK, SEASON
from .store import base_coefs, calibration

_CACHE = {}


def _american_dec(a):
    a = np.where(np.isnan(a) | (np.abs(a) < 100), -110.0, a)
    return 1 + np.where(a > 0, a / 100.0, 100.0 / np.abs(a))


def _data(conn, base):
    key = conn.execute("SELECT count(*), max(built_at) FROM train_games WHERE source = ?",
                       (f"kp{SEASON}",)).fetchone()
    fitted = conn.execute("SELECT fitted_at FROM base_models WHERE base = ?", (base,)).fetchone()
    key = (tuple(key), fitted[0] if fitted else None)
    hit = _CACHE.get(base)
    if hit and hit["key"] == key:
        return hit
    coefs = base_coefs(conn, base)
    if coefs is None:
        return None
    cur = training.load(conn, [f"kp{SEASON}"])
    cur = cur[(cur.date >= BACKFILL_START) & cur.line_spread.notna()].sort_values("date").reset_index(drop=True)
    comp = model.components(coefs, cur)
    dirs = {c: model._tilt_dir(cur, c) for c, d in CATEGORIES.items() if d["tilt"]}
    hit = {"key": key, "cur": cur, "coefs": coefs, "spread": comp["spread"]["value"], "total": comp["total"]["value"],
           "dirs": dirs, "tempo": (cur.h_adjTempo.values + cur.a_adjTempo.values) / 2, "k": calibration(conn, base)}
    _CACHE[base] = hit
    return hit


def _side(edge, k, cap, trust, price, other):
    e = np.clip(edge, -cap, cap) if cap else edge
    p = ndtr(k * trust * e)
    dec = _american_dec(price)
    ev = p * (dec - 1) - (1 - p)
    pa, pb = 1 / dec, 1 / _american_dec(other)
    return p, ev, dec, pa / (pa + pb)


def preview(conn, base, settings):
    d = _data(conn, base)
    if d is None:
        return None
    cur, k, sl = d["cur"], d["k"], settings["sliders"]
    trust = 0.5 + settings["trust"] / 10.0
    margin = d["spread"].copy()
    for c, r in d["coefs"]["spread"]["reach"].items():
        margin += (sl.get(c, 5) - 5) / 5 * r * d["dirs"][c]
    total = d["total"] + (sl.get("pace", 5) - 5) / 5 * d["coefs"]["total"]["reach"]["pace"] * d["tempo"]

    frames = []
    bt = settings["bet_types"]
    if bt in ("both", "spreads"):
        line = cur.line_spread.values
        e_home = margin + line
        ph, evh, dech, _ = _side(e_home, k["spread"], k["spread_cap"], trust, cur.spread_price_home.values, cur.spread_price_away.values)
        pa, eva, deca, _ = _side(-e_home, k["spread"], k["spread_cap"], trust, cur.spread_price_away.values, cur.spread_price_home.values)
        home = evh >= eva
        res = cur.pt_diff.values + line                    # + = home covered
        close = cur.close_spread.values
        frames.append(pd.DataFrame({
            "date": cur.date.values, "kind": "spread", "ev": np.where(home, evh, eva), "dec": np.where(home, dech, deca),
            "x": np.where(home, res, -res),
            "clv": np.where(home, line - close, close - line)}))   # home -5 -> close -7 = +2
    if bt in ("both", "totals"):
        line = cur.line_total.values
        e_over = total - line
        po, evo, deco, _ = _side(e_over, k["total"], k["total_cap"], trust, cur.over_price.values, cur.under_price.values)
        pu, evu, decu, _ = _side(-e_over, k["total"], k["total_cap"], trust, cur.under_price.values, cur.over_price.values)
        over = evo >= evu
        res = cur.pt_total.values - line
        close = cur.close_total.values
        frames.append(pd.DataFrame({
            "date": cur.date.values, "kind": "total", "ev": np.where(over, evo, evu), "dec": np.where(over, deco, decu),
            "x": np.where(over, res, -res), "clv": np.where(over, close - line, line - close)}))
    risk = RISK[settings["risk"]]
    c = pd.concat(frames, ignore_index=True)
    c = c[(c.ev > 0) & (c.ev >= risk["min_ev"])]
    c = c.sort_values("ev", ascending=False).groupby("date", sort=False).head(risk["max_picks"])
    b = c.dec - 1
    c = c.assign(stake=np.minimum(risk["kelly"] * (c.ev / b) * BANKROLL, MAX_STAKE).round(2))
    c = c[c.stake > 0]
    win, loss = c.x > 0, c.x < 0
    units = np.where(win, c.stake * (c.dec - 1), np.where(loss, -c.stake, 0.0))
    staked = float(c.stake.sum())
    moved = c.clv.notna() & (c.clv != 0)
    days = cur.date.nunique()
    by_day = pd.DataFrame({"date": c.date, "units": units}).groupby("date").units.sum()
    curve = by_day.reindex(sorted(cur.date.unique()), fill_value=0).cumsum()
    return {
        "base": base, "from": cur.date.min(), "to": cur.date.max(), "days": int(days),
        "picks": int(len(c)), "wins": int(win.sum()), "losses": int(loss.sum()), "pushes": int((c.x == 0).sum()),
        "units": round(float(units.sum()), 2), "staked": round(staked, 2),
        "roi": round(float(units.sum()) / staked, 4) if staked else None,
        "avg_ev": round(float(c.ev.mean()), 4) if len(c) else None,
        "avg_stake": round(float(c.stake.mean()), 2) if len(c) else None,
        "clv_pts": round(float(c.clv[c.clv.notna()].mean()), 2) if c.clv.notna().any() else None,
        "beat_close": round(float((c.clv[moved] > 0).mean()), 3) if moved.any() else None,
        "picks_per_day": round(len(c) / days, 2) if days else 0,
        "totals": int((c.kind == "total").sum()),
        "curve": [{"date": dd, "units": round(float(u), 2)} for dd, u in curve.items()],
    }
