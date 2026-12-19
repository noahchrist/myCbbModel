"""Run models over one day's games and store their picks (shared by daily and backfill).

A day = a US Central calendar day (the games panel's days). Each game is predicted with the
KenPom snapshot taken that morning (12:05 UTC) and priced at the consensus line at the pick time:
now for the live run, 13:00 UTC for a backfilled day. Games that tipped before the pick time are
skipped. Picks are stored in collect.db's home/away orientation; predictions are made with the
true home team first (games.site semi_away / away rows are flipped) and converted back.
"""
import json

import numpy as np
import pandas as pd

from ..pregame import central_day_bounds
from . import markets as mk
from . import model, pricing
from .common import APL, CATEGORIES, PICK_HOUR_UTC, SEASON, SITE_FLIP, SITE_VALUE, STATS, utc_now
from .store import calibration
from .training import expanding_league_total


def day_context(cconn, day, cutoff):
    """Everything about a day's games that doesn't depend on the model, or None if no games."""
    start, end = central_day_bounds(day)
    games = pd.read_sql("""select game_id, commence_time_utc, home_team, away_team, home_kpid, away_kpid, site
                           from games where season = ? and commence_time_utc >= ? and commence_time_utc < ?
                           and commence_time_utc > ? and home_kpid is not null and away_kpid is not null
                           order by commence_time_utc""", cconn, params=(SEASON, start, end, cutoff))
    if games.empty:
        return None
    snap = cconn.execute("select max(snapshot_date) from kenpom_norm where season = ? and snapshot_date <= ?",
                         (SEASON, day)).fetchone()[0]
    if snap is None:
        return None
    kp = pd.read_sql(f"select kpid, {', '.join(STATS + APL)} from kenpom_norm where season = ? and snapshot_date = ?",
                     cconn, params=(SEASON, snap)).set_index("kpid")
    games = games[games.home_kpid.isin(kp.index) & games.away_kpid.isin(kp.index)].reset_index(drop=True)
    if games.empty:
        return None
    # ranks (1 = highest z = best; for pace, fastest) of each category's lead stat
    lead = {c: d["lead"] for c, d in CATEGORIES.items()}
    rank = {s: kp[s].rank(ascending=False, method="min").astype(int) for s in set(lead.values())}
    flip = games.site.isin(SITE_FLIP).values
    true_h = np.where(flip, games.away_kpid, games.home_kpid)
    true_a = np.where(flip, games.home_kpid, games.away_kpid)
    df = pd.DataFrame({"site": games.site.map(lambda s: SITE_VALUE.get(s, 1.0)).values})
    for s in STATS:
        df[f"h_{s}"] = kp.loc[true_h, s].values
        df[f"a_{s}"] = kp.loc[true_a, s].values
    allg = pd.read_sql("select game_date_et date, pt_total from games where season = ? and pt_total is not null",
                       cconn, params=(SEASON,))
    df["lg_total"] = expanding_league_total([day] * len(df), allg)
    mkt = mk.markets(cconn, list(zip(games.game_id, games.commence_time_utc)), cutoff_for=lambda gid: cutoff)
    ranks = []
    for r in games.itertuples():
        ranks.append({c: (int(rank[s][r.home_kpid]), int(rank[s][r.away_kpid])) for c, s in lead.items()})
    return {"day": day, "cutoff": cutoff, "snapshot": snap, "games": games, "flip": flip, "df": df,
            "markets": mkt, "ranks": ranks, "n_teams": len(kp)}


def run_model(ctx, m, k):
    """Picks for one model on one day. m: {coefs, settings} (dicts)."""
    settings = m["settings"]
    comp = model.components(m["coefs"], ctx["df"], settings["sliders"])
    cands = []
    for i, g in enumerate(ctx["games"].itertuples()):
        mm = ctx["markets"].get(g.game_id, {}).get("morning")
        if not mm or mm["n_books"] == 0:
            continue
        sgn = -1.0 if ctx["flip"][i] else 1.0
        market = {"line_spread": mm["spread"], "spread_price_home": mm["spread_price_home"],
                  "spread_price_away": mm["spread_price_away"], "line_total": mm["total"],
                  "over_price": mm["over_price"], "under_price": mm["under_price"]}
        for c in pricing.candidates(market, sgn * comp["spread"]["value"][i], comp["total"]["value"][i], k, settings):
            c["i"] = i
            cands.append(c)
    # every market the model priced (pick or not): feeds Community Picks' all-model average EV
    evals = [(ctx["games"].iloc[c["i"]].game_id, c["bet_type"],
              c["model_prob"] if c["side"] in ("home", "over") else 1 - c["model_prob"]) for c in cands]
    picks = pricing.select(cands, settings)
    for p in picks:
        i = p["i"]
        if p["bet_type"] == "spread":
            side_sign = (1 if p["side"] == "home" else -1) * (-1 if ctx["flip"][i] else 1)
        else:
            side_sign = 1 if p["side"] == "over" else -1
        p["explain"] = model.explain(comp, p["bet_type"], i, side_sign, settings["sliders"], ctx["ranks"][i])
    return picks, evals


def store_picks(mconn, ctx, model_id, picks, source, created_at=None, evals=()):
    created_at = created_at or utc_now()
    g = ctx["games"]
    mconn.executemany("INSERT OR REPLACE INTO model_evals VALUES (?, ?, ?, ?, ?)",
                      [(model_id, ctx["day"], gid, bt, round(float(p), 4)) for gid, bt, p in evals])
    for p in picks:
        r = g.iloc[p["i"]]
        mconn.execute(
            """INSERT OR IGNORE INTO model_picks (model_id, game_id, pick_day, created_at, source, commence_time,
                   home_team, away_team, bet_type, side, line, price, market_prob, model_value, model_prob, edge,
                   ev, stake, explain)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (model_id, r.game_id, ctx["day"], created_at, source, r.commence_time_utc, r.home_team, r.away_team,
             p["bet_type"], p["side"], float(p["line"]), int(p["price"]), round(p["market_prob"], 4),
             round(float(p["model_value"]), 2), round(p["model_prob"], 4), round(float(p["edge"]), 2),
             round(p["ev"], 4), p["stake"], json.dumps(p["explain"])))
    mconn.execute("INSERT OR REPLACE INTO model_runs VALUES (?, ?, ?, ?, ?)",
                  (model_id, ctx["day"], created_at, len(g), len(picks)))


def load_models(mconn, ids=None):
    q = "SELECT id, base, coefs, settings FROM models WHERE status = 'active'"
    rows = mconn.execute(q + (f" AND id IN ({','.join('?' * len(ids))})" if ids else ""), ids or []).fetchall()
    return [{"id": r[0], "base": r[1], "coefs": json.loads(r[2]), "settings": json.loads(r[3])} for r in rows]


def run_day(mconn, cconn, day, models, source, cutoff=None):
    """Run each model that hasn't run on `day` yet. cutoff None = 13:00 UTC that day (backfill).
    Returns {model_id: n_picks}."""
    done = {r[0] for r in mconn.execute("SELECT model_id FROM model_runs WHERE pick_day = ?", (day,))}
    todo = [m for m in models if m["id"] not in done]
    if not todo:
        return {}
    cutoff = cutoff or f"{day}T{PICK_HOUR_UTC:02d}:00:00Z"
    ctx = day_context(cconn, day, cutoff)
    out = {}
    ks = {}
    for m in todo:
        if ctx is None:
            mconn.execute("INSERT OR REPLACE INTO model_runs VALUES (?, ?, ?, 0, 0)", (m["id"], day, utc_now()))
            out[m["id"]] = 0
            continue
        k = ks.setdefault(m["base"], calibration(mconn, m["base"]))
        picks, evals = run_model(ctx, m, k)
        store_picks(mconn, ctx, m["id"], picks, source, created_at=cutoff if source == "backfill" else None,
                    evals=evals)
        out[m["id"]] = len(picks)
    mconn.commit()
    return out
