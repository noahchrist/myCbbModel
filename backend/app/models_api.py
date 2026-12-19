"""Models tab API on the new engine (app/engine): build, list, inspect, delete models; builder
preview; Community Picks.

Who is calling comes only from auth's current_user / optional_user. A model's settings and
picks are visible to its owner only; Community Picks shows aggregates without model names.
"""
import json
import re
import statistics
from collections import Counter, defaultdict
from datetime import date as date_cls

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import pregame
from .auth import User, current_user
from .engine import common, preview as pv, pricing
from .engine.backfill import backfill
from .engine.create import clean_settings, create
from .engine.picks import load_models
from .engine.store import calibration

router = APIRouter()
COMMUNITY_MIN_EV = 0.0   # a pick is a community pick when the all-model average EV is above this


# ------------------------------------------------------------------------------------- helpers
def _day(d):
    if d == "today":
        return common.today_central()
    try:
        date_cls.fromisoformat(d)
    except ValueError:
        raise HTTPException(400, "date must be YYYY-MM-DD")
    return d


def _stats(rows):
    """Record, units, ROI, CLV of a list of model_picks rows."""
    graded = [r for r in rows if r["result"] and r["result"] != "void"]
    staked = sum(r["stake"] for r in graded)
    units = sum(r["units"] or 0 for r in graded)
    clv = [r["clv_pts"] for r in rows if r["clv_pts"] is not None]
    moved = [c for c in clv if c != 0]
    return {
        "picks": len(rows), "pending": sum(r["result"] is None for r in rows),
        "wins": sum(r["result"] == "win" for r in graded), "losses": sum(r["result"] == "loss" for r in graded),
        "pushes": sum(r["result"] == "push" for r in graded),
        "units": round(units, 2), "staked": round(staked, 2),
        "roi": round(units / staked, 4) if staked else None,
        "bankroll": round(common.BANKROLL + units, 2),
        "clv_pts": round(statistics.mean(clv), 2) if clv else None,
        "beat_close": round(sum(c > 0 for c in moved) / len(moved), 3) if moved else None,
    }


def _pick_text(r):
    if r["bet_type"] == "total":
        return f"{'Over' if r['side'] == 'over' else 'Under'} {r['line']:g}"
    team = r["home_team"] if r["side"] == "home" else r["away_team"]
    return f"{team} {'+' if r['line'] > 0 else ''}{r['line']:g}" if r["line"] else f"{team} PK"


def _pick_out(r):
    return {
        "id": r["id"], "game_id": r["game_id"], "pick_day": r["pick_day"], "commence_time": r["commence_time"],
        "home_team": r["home_team"], "away_team": r["away_team"], "bet_type": r["bet_type"], "side": r["side"],
        "pick": _pick_text(r), "line": r["line"], "price": r["price"], "market_prob": r["market_prob"],
        "model_value": r["model_value"], "model_prob": r["model_prob"], "edge": r["edge"], "ev": r["ev"],
        "stake": r["stake"], "explain": json.loads(r["explain"] or "[]"), "close_line": r["close_line"],
        "close_price": r["close_price"], "clv_pts": r["clv_pts"], "clv_prob": r["clv_prob"],
        "home_score": r["home_score"], "away_score": r["away_score"], "result": r["result"], "units": r["units"],
        "source": r["source"],
    }


def _model_out(m, rows):
    s = json.loads(m["settings"])
    return {"id": m["id"], "name": m["name"], "base": m["base"], "base_label": common.BASES[m["base"]]["label"],
            "created_at": m["created_at"], "settings": s, "risk_label": common.RISK[s["risk"]]["label"],
            "stats": _stats(rows)}


def _owned(conn, model_id, user):
    m = conn.execute("SELECT * FROM models WHERE id = ? AND status = 'active'", (model_id,)).fetchone()
    if m is None or m["user_id"] != user.id:
        raise HTTPException(404, "model not found")
    return m


# ----------------------------------------------------------------------------------------- meta
@router.get("/models/meta")
def meta():
    """Everything the builder needs: bases, categories, presets, limits."""
    conn = common.master(readonly=True)
    try:
        ks = {b: calibration(conn, b) for b in common.BASES}
    finally:
        conn.close()
    return {
        "bases": [{"key": k, **v, "k_spread": round(ks[k]["spread"], 4)} for k, v in common.BASES.items()],
        "categories": [{"key": k, "label": d["label"], "stats": d["tilt"] + d["model"]} for k, d in common.CATEGORIES.items()],
        "risk": [{"key": k, **v} for k, v in common.RISK.items()],
        "defaults": common.default_settings(), "max_models": common.MAX_MODELS_PER_USER,
        "bankroll": common.BANKROLL, "max_stake": common.MAX_STAKE, "picks_from": common.BACKFILL_START,
    }


@router.get("/models/names")
def names():
    conn = common.master(readonly=True)
    try:
        rows = conn.execute("SELECT modelName FROM modelNames WHERE userId IS NULL ORDER BY RANDOM() LIMIT 5").fetchall()
    finally:
        conn.close()
    return {"names": [r[0] for r in rows]}


# ---------------------------------------------------------------------------------- my models
@router.get("/models/mine")
def my_models(user: User = Depends(current_user)):
    conn = common.master(readonly=True)
    try:
        ms = conn.execute("SELECT * FROM models WHERE user_id = ? AND status = 'active' ORDER BY id", (user.id,)).fetchall()
        out = []
        for m in ms:
            rows = conn.execute("SELECT * FROM model_picks WHERE model_id = ?", (m["id"],)).fetchall()
            out.append(_model_out(m, rows))
    finally:
        conn.close()
    limit = None if user.role == "admin" else common.MAX_MODELS_PER_USER
    return {"models": out, "limit": limit, "can_create": limit is None or len(out) < limit}


@router.get("/models/{model_id}")
def model_detail(model_id: int, user: User = Depends(current_user)):
    conn = common.master(readonly=True)
    try:
        m = _owned(conn, model_id, user)
        rows = conn.execute("SELECT * FROM model_picks WHERE model_id = ? ORDER BY pick_day DESC, commence_time",
                            (model_id,)).fetchall()
    finally:
        conn.close()
    out = _model_out(m, rows)
    coefs = json.loads(m["coefs"])
    out["weights"] = [{"cat": c, "label": d["label"],
                       "learned": round(sum(coefs["spread"]["coef"][s] for s in d["tilt"] + d["model"]), 2),
                       "reach": round(coefs["spread"]["reach"].get(c, 0), 2)}
                      for c, d in common.CATEGORIES.items()]
    out["home_court"] = round(coefs["spread"]["coef"]["site"], 2)
    out["by_type"] = {bt: _stats([r for r in rows if r["bet_type"] == bt]) for bt in ("spread", "total")}
    today = common.today_central()
    out["today"] = today
    out["picks"] = [_pick_out(r) for r in rows]
    return out


class ModelIn(BaseModel):
    name: str
    base: str
    settings: dict


@router.post("/models")
def create_model(body: ModelIn, user: User = Depends(current_user)):
    name = re.sub(r"\s+", " ", body.name).strip()
    if not 2 <= len(name) <= 40:
        raise HTTPException(400, "Name must be 2-40 characters")
    try:
        settings = clean_settings(body.settings)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if body.base not in common.BASES:
        raise HTTPException(400, "Unknown base model")
    conn = common.master()
    try:
        n = conn.execute("SELECT count(*) FROM models WHERE user_id = ? AND status = 'active'", (user.id,)).fetchone()[0]
        if user.role != "admin" and n >= common.MAX_MODELS_PER_USER:
            raise HTTPException(400, f"You can have {common.MAX_MODELS_PER_USER} models. Delete one to build another.")
        if conn.execute("SELECT 1 FROM models WHERE user_id = ? AND status = 'active' AND lower(name) = lower(?)",
                        (user.id, name)).fetchone():
            raise HTTPException(400, "You already have a model with that name")
        mid = create(conn, user.id, name, body.base, settings)
        conn.execute("UPDATE modelNames SET userId = ? WHERE modelName = ? AND userId IS NULL", (user.id, name))
        conn.commit()
        cconn = common.collect()
        try:
            backfill(conn, cconn, load_models(conn, [mid]))
        finally:
            cconn.close()
        m = conn.execute("SELECT * FROM models WHERE id = ?", (mid,)).fetchone()
        rows = conn.execute("SELECT * FROM model_picks WHERE model_id = ?", (mid,)).fetchall()
        return _model_out(m, rows)
    finally:
        conn.close()


class PreviewIn(BaseModel):
    base: str
    settings: dict


@router.post("/models/preview")
def preview(body: PreviewIn, user: User = Depends(current_user)):
    try:
        settings = clean_settings(body.settings)
    except ValueError as e:
        raise HTTPException(400, str(e))
    if body.base not in common.BASES:
        raise HTTPException(400, "Unknown base model")
    conn = common.master(readonly=True)
    try:
        res = pv.preview(conn, body.base, settings)
    finally:
        conn.close()
    if res is None:
        raise HTTPException(503, "Base models are not fitted yet")
    return res


@router.delete("/models/{model_id}")
def delete_model(model_id: int, user: User = Depends(current_user)):
    conn = common.master()
    try:
        _owned(conn, model_id, user)
        conn.execute("UPDATE models SET status = 'deleted' WHERE id = ?", (model_id,))
        conn.commit()
    finally:
        conn.close()
    return {"ok": True}


# ------------------------------------------------------------------------------ community picks
@router.get("/community-picks/{date}")
def community_picks(date: str):
    """Every model's picks for a day, grouped by game + bet + side, best community EV first. A
    community pick = positive EV at the average chance of all models that priced the game (models
    that passed count too), however many models actually took it. No model names."""
    day = _day(date)
    conn = common.master(readonly=True)
    try:
        rows = conn.execute("SELECT * FROM model_picks WHERE pick_day = ?", (day,)).fetchall()
        evals = defaultdict(list)   # (game, bet_type) -> each model's P(home covers) / P(over)
        for gid, bt, p in conn.execute("SELECT game_id, bet_type, p_first FROM model_evals WHERE pick_day = ?", (day,)):
            evals[(gid, bt)].append(p)
        n_active = conn.execute("SELECT count(*) FROM models WHERE status = 'active'").fetchone()[0]
        n_ran = conn.execute("SELECT count(*) FROM model_runs WHERE pick_day = ?", (day,)).fetchone()[0]
        first, last = conn.execute("SELECT min(pick_day), max(pick_day) FROM model_picks").fetchone()
        prev_day = conn.execute("SELECT max(pick_day) FROM model_picks WHERE pick_day < ?", (day,)).fetchone()[0]
        next_day = conn.execute("SELECT min(pick_day) FROM model_picks WHERE pick_day > ?", (day,)).fetchone()[0]
    finally:
        conn.close()
    groups = defaultdict(list)
    for r in rows:
        groups[(r["game_id"], r["bet_type"], r["side"])].append(r)
    by_market = Counter()
    for (gid, bt, _), g in groups.items():
        by_market[(gid, bt)] += len(g)
    picks = []
    for (gid, bt, side), g in groups.items():
        line = Counter(r["line"] for r in g).most_common(1)[0][0]
        on_line = [r for r in g if r["line"] == line]
        price = int(statistics.median(r["price"] for r in on_line))
        # community view: the average chance over every model that priced this market today (those
        # that passed included), and the EV of that chance at the line's price
        ev_ps = evals.get((gid, bt))
        if ev_ps:
            first = statistics.mean(ev_ps)
            p = first if side in ("home", "over") else 1 - first
        else:   # picks made before model_evals existed: the backing models only
            p = statistics.mean(r["model_prob"] for r in g)
        dec = pricing.decimal(price)
        cons_ev = p * (dec - 1) - (1 - p)
        cats = defaultdict(lambda: {"pts": 0.0, "n": 0})
        ranks = {}
        for r in g:
            for e in json.loads(r["explain"] or "[]"):
                cats[e["cat"]]["pts"] += e["pts"]
                cats[e["cat"]]["n"] += 1
                cats[e["cat"]]["label"] = e["label"]
                if "home_rank" in e:
                    ranks[e["cat"]] = (e["home_rank"], e["away_rank"], e.get("stat"))
        top = sorted(cats.items(), key=lambda kv: -kv[1]["pts"])[:3]
        clv = [r["clv_pts"] for r in g if r["clv_pts"] is not None]
        first_r = g[0]
        picks.append({
            "key": f"{gid}|{bt}|{side}", "game_id": gid, "bet_type": bt, "side": side,
            "pick": _pick_text({**dict(first_r), "line": line}), "line": line, "price": price,
            "home_team": first_r["home_team"], "away_team": first_r["away_team"],
            "commence_time": first_r["commence_time"],
            "home_score": first_r["home_score"], "away_score": first_r["away_score"],
            "result": next((r["result"] for r in g if r["result"]), None),   # win | loss | push | void
            "n_models": len(g), "opposed": by_market[(gid, bt)] - len(g), "n_priced": len(ev_ps or g),
            "market_prob": round(statistics.mean(r["market_prob"] for r in g), 4),
            "consensus_prob": round(p, 4), "consensus_ev": round(cons_ev, 4),
            "avg_stake": round(statistics.mean(r["stake"] for r in g), 2),
            "avg_edge": round(statistics.mean(r["edge"] for r in g), 2),
            "clv_pts": round(statistics.mean(clv), 2) if clv else None,
            "close_line": next((r["close_line"] for r in g if r["close_line"] is not None), None),
            "categories": [{"cat": c, "label": v["label"], "avg_pts": round(v["pts"] / len(g), 2), "n": v["n"],
                            **({"home_rank": ranks[c][0], "away_rank": ranks[c][1], "stat": ranks[c][2]} if c in ranks else {})}
                           for c, v in top],
            "spread_of_models": sorted([{"prob": round(r["model_prob"], 4), "ev": round(r["ev"], 4), "stake": r["stake"]}
                                        for r in g], key=lambda x: -x["ev"]),
            "community_pick": cons_ev > COMMUNITY_MIN_EV,
        })
    picks.sort(key=lambda x: -x["consensus_ev"])
    return {"date": day, "n_models": n_ran, "n_active": n_active, "min_ev": COMMUNITY_MIN_EV, "picks": picks,
            "first_date": first, "last_date": last, "prev_date": prev_day, "next_date": next_day,
            "today": pregame.today_central()}
