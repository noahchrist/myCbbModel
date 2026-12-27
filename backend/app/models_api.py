"""Models tab API on the new engine (app/engine): build, list, inspect, delete models; builder
preview; Community Picks.

Who is calling comes only from auth's current_user / optional_user. A model's settings and
picks are visible to its owner only; Community Picks shows aggregates without model names.
"""
import hashlib
import json
import re
import statistics
import threading
from collections import Counter, defaultdict
from datetime import date as date_cls, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import pregame
from .auth import User, current_user, optional_user
from .engine import common, preview as pv, pricing
from .engine.create import clean_settings, create
from .engine.store import calibration
from .team_names import display_name

router = APIRouter()
# One build at a time: caps the memory a fit takes, and makes the model-limit / duplicate-name checks safe
# against simultaneous requests (the API runs as one process).
_BUILD_LOCK = threading.Lock()
# models that take part in Community Picks (picks, average chance, support counts, record); deleted ones still do
IN_COMMUNITY = "model_id NOT IN (SELECT id FROM models WHERE community = 0)"
COMMUNITY_MIN_EV = 0.0   # a pick is a community pick when the all-model average EV is above this


# ------------------------------------------------------------------------------------- helpers
def _day(d):
    if d == "today":
        return common.today_central()
    try:
        pregame.parse_day(d)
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


def _pick_text(r, short=False):
    """"Texas A&M Aggies +7.5" / "Over 141.5"; `short` drops the mascot (phones, tablets)."""
    if r["bet_type"] == "total":
        return f"{'Over' if r['side'] == 'over' else 'Under'} {r['line']:g}"
    team = r["home_team"] if r["side"] == "home" else r["away_team"]
    team = short_name(team) if short else team
    return f"{team} {'+' if r['line'] > 0 else ''}{r['line']:g}" if r["line"] else f"{team} PK"


_SHORT = {}


def short_name(team):
    """School name without the mascot ("St. John's Red Storm" -> "St. John's"), from teamsMaster, shortened by team_names."""
    if not _SHORT:
        conn = common.master(readonly=True)
        try:
            _SHORT.update((full, display_name(kpid, name)) for full, name, kpid in conn.execute(
                "SELECT theoddsTeamName, teamName, kpid FROM teamsMaster "
                "WHERE theoddsTeamName IS NOT NULL AND teamName IS NOT NULL"))
        finally:
            conn.close()
    return _SHORT.get(team) or team


def _pick_out(r):
    return {"home_short": short_name(r["home_team"]), "away_short": short_name(r["away_team"]),
        "id": r["id"], "game_id": r["game_id"], "pick_day": r["pick_day"], "commence_time": r["commence_time"],
        "home_team": r["home_team"], "away_team": r["away_team"], "bet_type": r["bet_type"], "side": r["side"],
        "pick": _pick_text(r), "pick_short": _pick_text(r, short=True), "line": r["line"], "price": r["price"], "market_prob": r["market_prob"],
        "model_value": r["model_value"], "model_prob": r["model_prob"], "edge": r["edge"], "ev": r["ev"],
        "stake": r["stake"], "explain": json.loads(r["explain"] or "[]"), "close_line": r["close_line"],
        "close_price": r["close_price"], "clv_pts": r["clv_pts"], "clv_prob": r["clv_prob"],
        "home_score": r["home_score"], "away_score": r["away_score"], "result": r["result"], "units": r["units"],
        "source": r["source"],
    }


# Lifter palette: shades of blue, orange, yellow and grey / white / black (the site's colours).
# Which part may wear which: hair not black / white (the eyes and face would vanish into it),
# plates not white (invisible on a light card), belt not dark (it sits between shirt and pants).
PALETTE = [  # (hex, family, hair, plates, belt)
    ("#123f6b", "blue", 1, 1, 1), ("#2f6fb0", "blue", 1, 1, 1), ("#4f8fd6", "blue", 1, 1, 1),
    ("#68ace8", "blue", 1, 1, 1), ("#9ccbf2", "blue", 1, 1, 1),
    ("#a8501f", "orange", 1, 1, 1), ("#d9691f", "orange", 1, 1, 1), ("#ef8a3c", "orange", 1, 1, 1),
    ("#e8a468", "orange", 1, 1, 1),
    ("#b8901c", "yellow", 1, 1, 1), ("#e0b12e", "yellow", 1, 1, 1), ("#f2cd5c", "yellow", 1, 1, 1),
    ("#f6df96", "yellow", 1, 1, 1),
    ("#1c1c1c", "grey", 0, 1, 0), ("#4d4d4d", "grey", 0, 1, 0), ("#8c8c8c", "grey", 1, 1, 1),
    ("#bdbdbd", "grey", 1, 1, 1), ("#fafafa", "grey", 0, 0, 1),
]

PALE = {"#9ccbf2", "#f6df96"}


def _luma(hexcolor):
    r, g, b = (int(hexcolor[i:i + 2], 16) for i in (1, 3, 5))
    return 0.299 * r + 0.587 * g + 0.114 * b


def lifter_colors(settings, seed, owner=None):
    """A model's lifter colours (hair, weights, belt) + `accent` (its card's border / name colour) +
    `character` (which lifter: one of common.CHARACTERS, or "press" = the logo's lifter for the owner's models),
    fixed by its settings + seed, like last season's slider colours. A hash, so the colours don't
    reveal the (owner-only) sliders. Three different palette colours from at least two families;
    the accent is the darkest non-grey, non-pale one (a pale border / name would wash out)."""
    key = json.dumps({"s": settings.get("sliders"), "t": settings.get("trust"), "r": settings.get("risk"),
                      "seed": seed}, sort_keys=True)
    h = hashlib.sha256(key.encode()).digest()
    for attempt in range(0, len(h) - 3, 3):
        picks = []
        for part, byte in zip((2, 3, 4), h[attempt:attempt + 3]):
            ok = [p for p in PALETTE if p[part]]
            picks.append(ok[byte % len(ok)])
        fams = {p[1] for p in picks}
        strong = [p[0] for p in picks if p[1] != "grey" and p[0] not in PALE]
        if len({p[0] for p in picks}) == 3 and len(fams) >= 2 and strong:
            break
    hair, weights, belt = (p[0] for p in picks)
    accent = min(strong, key=_luma)
    character = ("press" if _reserved(owner) else common.CHARACTERS[h[-1] % len(common.CHARACTERS)])
    return {"hair": hair, "weights": weights, "belt": belt, "accent": accent, "character": character}


def _reserved(owner):
    """owner = (username, role) of the model's owner, or None."""
    return bool(owner) and (owner[1] == "admin" or (owner[0] or "").lower() in common.PRESS_USERS)


def _labels(base, risk):
    return {"base_label": common.BASES[base]["label"], "risk_label": common.RISK[risk]["label"],
            "archetype": common.ARCHETYPES[(base, risk)]}


def _cumulative(rows, start, key, field="units"):
    """[{day, <key>}]: `start` the day before the first pick day, then every calendar day to the last graded
    one: start + the rows' `field` (units won) summed over picks made through that day (quiet days carry
    over). `rows` need pick_day, result and `field`."""
    graded = [r for r in rows if r["result"] and r["result"] != "void"]
    if not graded:
        return []
    by_day = defaultdict(float)
    for r in graded:
        by_day[r["pick_day"]] += r[field] or 0
    d, end = date_cls.fromisoformat(min(r["pick_day"] for r in rows)), date_cls.fromisoformat(max(by_day))
    total = start
    out = [{"day": (d - timedelta(days=1)).isoformat(), key: start}]
    while d <= end:
        total += by_day.get(d.isoformat(), 0.0)
        out.append({"day": d.isoformat(), key: round(total, 2)})
        d += timedelta(days=1)
    return out


def _bankroll(rows):
    """A model's bankroll by day: 100 units before its first pick, then every day's close."""
    return _cumulative(rows, common.BANKROLL, "bankroll")


def _by_day(rows):
    """{day: {n, wins, losses}}: how many picks a model made each day and how they did (its collapsed card)."""
    out = {}
    for r in rows:
        d = out.setdefault(r["pick_day"], {"n": 0, "wins": 0, "losses": 0})
        d["n"] += 1
        if r["result"] in ("win", "loss"):
            d["wins" if r["result"] == "win" else "losses"] += 1
    return out


def _model_out(conn, m, rows, user):
    """One of `user`'s own models (callers check ownership)."""
    last_run = conn.execute("SELECT max(pick_day) FROM model_runs WHERE model_id = ?", (m["id"],)).fetchone()[0]
    s = json.loads(m["settings"])
    return {"bankroll": _bankroll(rows), "colors": lifter_colors(s, m["seed"], (user.username, user.role)), "id": m["id"], "name": m["name"], "base": m["base"], **_labels(m["base"], s["risk"]),
            "created_at": m["created_at"], "settings": s, "last_run": last_run,
            "stats": _stats(rows), "by_day": _by_day(rows)}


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
        "bases": [{"key": k, **v, "k_spread": round(ks[k]["spread"], 4)} for k, v in reversed(common.BASES.items())],  # oldest data first
        "categories": [{"key": k, "label": d["label"], "stats": d["tilt"] + d["model"]} for k, d in common.CATEGORIES.items()],
        "risk": [{"key": k, **v} for k, v in common.RISK.items()],
        "defaults": common.default_settings(), "max_models": common.MAX_MODELS_PER_USER,
        "bankroll": common.BANKROLL, "max_stake": common.MAX_STAKE, "picks_from": common.BACKFILL_START,
    }


@router.get("/models/names")
def names():
    conn = common.master(readonly=True)
    try:
        rows = conn.execute("SELECT modelName FROM modelNames WHERE userId IS NULL ORDER BY RANDOM() LIMIT 3").fetchall()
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
            out.append(_model_out(conn, m, rows, user))
    finally:
        conn.close()
    limit = None if user.role == "admin" else common.MAX_MODELS_PER_USER
    return {"models": out, "limit": limit, "can_create": limit is None or len(out) < limit}


@router.get("/models/all")
def all_models(user: User | None = Depends(optional_user)):
    """Every active model's season record for the public model cards: name, owner, base, risk and
    bet types, plus stats. No sliders, coefficients or picks (those stay owner-only). `all` = the
    same stats over every model's picks together (deleted models included, so a delete never changes the record), `all_series` its units won by day; `community` /
    `community_series` = the community picks' record (1 unit on each) and wins minus losses by day. Best ROI first (no graded
    picks last)."""
    conn = common.master(readonly=True)
    try:
        ms = conn.execute("""SELECT m.*, u.username, u.role FROM models m JOIN users u ON u.id = m.user_id
                             WHERE m.status = 'active'""").fetchall()
        picks = defaultdict(list)
        for r in conn.execute("SELECT * FROM model_picks"):   # deleted models' too: they still count in `all`
            picks[r["model_id"]].append(r)
        community = _community_record(conn)
    finally:
        conn.close()
    out = []
    for m in ms:
        s = json.loads(m["settings"])
        out.append({"id": m["id"], "name": m["name"], "owner": m["username"], "colors": lifter_colors(s, m["seed"], (m["username"], m["role"])),
                    "mine": user is not None and m["user_id"] == user.id,
                    "base": m["base"], **_labels(m["base"], s["risk"]),
                    "risk": s["risk"],
                    "created_at": m["created_at"], "stats": _stats(picks[m["id"]])})
    out.sort(key=lambda x: (x["stats"]["roi"] is None, -(x["stats"]["roi"] or 0), x["name"]))
    every = [r for rows in picks.values() for r in rows]
    return {"models": out, "all": _stats(every), "all_series": _cumulative(every, 0.0, "units"),
            "community": _stats(community), "community_series": _cumulative(community, 0, "net", "net"),
            "picks_from": common.BACKFILL_START}


@router.get("/models/{model_id}")
def model_detail(model_id: int, user: User = Depends(current_user)):
    conn = common.master(readonly=True)
    try:
        m = _owned(conn, model_id, user)
        rows = conn.execute("SELECT * FROM model_picks WHERE model_id = ? ORDER BY pick_day DESC, commence_time",
                            (model_id,)).fetchall()
        out = _model_out(conn, m, rows, user)
    finally:
        conn.close()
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
    with _BUILD_LOCK:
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
            # no backfill: a new model starts 0-0 and makes its first picks at the next morning's run
            # (the builder's preview shows how it would have done)
            m = conn.execute("SELECT * FROM models WHERE id = ?", (mid,)).fetchone()
            rows = conn.execute("SELECT * FROM model_picks WHERE model_id = ?", (mid,)).fetchall()
            return _model_out(conn, m, rows, user)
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
        m = _owned(conn, model_id, user)
        conn.execute("UPDATE models SET status = 'deleted' WHERE id = ?", (model_id,))
        # back on offer, unless another active model (anyone's) still has it
        conn.execute("""UPDATE modelNames SET userId = NULL WHERE modelName = ? AND NOT EXISTS
                        (SELECT 1 FROM models WHERE name = ? AND status = 'active')""", (m["name"], m["name"]))
        conn.commit()
    finally:
        conn.close()
    return {"ok": True}


# ------------------------------------------------------------------------------ community picks
def _community(rows, evals):
    """Every side any model picked on one day (model_picks `rows` of that day), grouped by game + bet +
    side, with its community chance / EV from `evals` ((game, bet_type) -> each model's P(home covers) /
    P(over)) and `community_pick` = that EV above COMMUNITY_MIN_EV."""
    groups = defaultdict(list)
    for r in rows:
        groups[(r["game_id"], r["bet_type"], r["side"])].append(r)
    picks = []
    for (gid, bt, side), g in groups.items():
        line = Counter(r["line"] for r in g).most_common(1)[0][0]
        on_line = [r for r in g if r["line"] == line]
        price = int(statistics.median(r["price"] for r in on_line))
        # community view: the average chance over every model that priced this market today (those
        # that passed included), and the EV of that chance at the line's price
        ev_ps = evals.get((gid, bt))
        if ev_ps:
            p_first = statistics.mean(ev_ps)
            p = p_first if side in ("home", "over") else 1 - p_first
        else:   # picks made before model_evals existed: the backing models only
            p = statistics.mean(r["model_prob"] for r in g)
        dec = pricing.decimal(price)
        cons_ev = p * (dec - 1) - (1 - p)
        # how far the models' support goes: bet it ⊆ see +EV (at this price) ⊆ lean this way (above the market's chance)
        market = statistics.median(r["market_prob"] for r in on_line)
        side_ps = [q if side in ("home", "over") else 1 - q for q in (ev_ps or [])]
        n_ev = max(len(g), sum(q * dec - 1 > 0 for q in side_ps))
        n_lean = max(n_ev, sum(q > market for q in side_ps))
        clv = [r["clv_pts"] for r in g if r["clv_pts"] is not None]
        first_r = g[0]
        picks.append({
            "key": f"{gid}|{bt}|{side}", "game_id": gid, "bet_type": bt, "side": side,
            "pick": _pick_text({**dict(first_r), "line": line}),
            "pick_short": _pick_text({**dict(first_r), "line": line}, short=True), "line": line, "price": price,
            "home_short": short_name(first_r["home_team"]), "away_short": short_name(first_r["away_team"]),
            "home_team": first_r["home_team"], "away_team": first_r["away_team"],
            "commence_time": first_r["commence_time"],
            "home_score": first_r["home_score"], "away_score": first_r["away_score"],
            "result": next((r["result"] for r in on_line if r["result"]), None),   # win | loss | push | void (at the shown line)
            "n_models": len(g), "n_ev": n_ev, "n_lean": n_lean, "n_priced": len(ev_ps or g),
            "consensus_prob": round(p, 4), "consensus_ev": round(cons_ev, 4),
            "clv_pts": round(statistics.mean(clv), 2) if clv else None,
            "community_pick": cons_ev > COMMUNITY_MIN_EV,
        })
    return picks


def _community_record(conn):
    """Every day's community picks so far as model_picks-like rows with a flat 1-unit stake at the shown
    price (win = the price's profit, loss = -1, push 0) and `net` (win +1, loss -1), for _stats / _cumulative."""
    rows, evals = defaultdict(list), defaultdict(lambda: defaultdict(list))
    for r in conn.execute(f"SELECT * FROM model_picks WHERE {IN_COMMUNITY}"):
        rows[r["pick_day"]].append(r)
    for day, gid, bt, p in conn.execute(f"SELECT pick_day, game_id, bet_type, p_first FROM model_evals WHERE {IN_COMMUNITY}"):
        evals[day][(gid, bt)].append(p)
    out = []
    for day, day_rows in rows.items():
        for p in _community(day_rows, evals.get(day, {})):
            if not p["community_pick"]:
                continue
            res = p["result"]
            won = pricing.decimal(p["price"]) - 1
            u = won if res == "win" else -1.0 if res == "loss" else 0.0 if res == "push" else None
            out.append({"pick_day": day, "result": res, "stake": 1.0, "units": u, "clv_pts": p["clv_pts"],
                        "net": 1 if res == "win" else -1 if res == "loss" else 0})
    return out


@router.get("/community-picks/{date}")
def community_picks(date: str):
    """Community picks for a day, best community EV first: sides any model picked, grouped by game +
    bet + side, kept when the EV at the average chance of all models that priced the game (models
    that passed count too) is above COMMUNITY_MIN_EV, however many models actually took it.
    `n_considered` = sides picked by at least one model before that filter. No model names."""
    day = _day(date)
    conn = common.master(readonly=True)
    try:
        rows = conn.execute(f"SELECT * FROM model_picks WHERE pick_day = ? AND {IN_COMMUNITY}", (day,)).fetchall()
        evals = defaultdict(list)   # (game, bet_type) -> each model's P(home covers) / P(over)
        for gid, bt, p in conn.execute(f"SELECT game_id, bet_type, p_first FROM model_evals WHERE pick_day = ? AND {IN_COMMUNITY}", (day,)):
            evals[(gid, bt)].append(p)
        n_active = conn.execute("SELECT count(*) FROM models WHERE status = 'active' AND community = 1").fetchone()[0]
        n_ran = conn.execute(f"SELECT count(*) FROM model_runs WHERE pick_day = ? AND {IN_COMMUNITY}", (day,)).fetchone()[0]
        # the days with picks count every model: the date picker they feed is shared with My Models
        first, last = conn.execute("SELECT min(pick_day), max(pick_day) FROM model_picks").fetchone()
        prev_day = conn.execute("SELECT max(pick_day) FROM model_picks WHERE pick_day < ?", (day,)).fetchone()[0]
        next_day = conn.execute("SELECT min(pick_day) FROM model_picks WHERE pick_day > ?", (day,)).fetchone()[0]
    finally:
        conn.close()
    picks = _community(rows, evals)
    considered = len(picks)
    picks = [p for p in picks if p["community_pick"]]   # only community picks are shown
    picks.sort(key=lambda x: -x["consensus_ev"])
    return {"date": day, "n_models": n_ran, "n_active": n_active, "min_ev": COMMUNITY_MIN_EV, "picks": picks,
            "n_considered": considered, "state": pregame.get_day_state(day),
            "first_date": first, "last_date": last, "prev_date": prev_day, "next_date": next_day,
            "today": pregame.today_central()}
