"""Models tab: Community Picks, the collective picks of every model for one day.

Reads master.db `modelPredictionsMM` (one row per model + game + bet; the season-2026 / March Madness
tables until the model scripts move to collect.db). A day is `datePredicted`. Picks are grouped by game
and pick text ("Over 160.5", "Duke -3.5"), so models that agree on the same bet at the same line count
together; models on the other side of the same game and bet type are counted as `opposed`.
"""
import sqlite3
from collections import defaultdict
from statistics import mean

from .paths import DB_PATH

HOUSE_MODEL_ID = 999  # internal baseline model, never shown


def _pick_text(summary: str | None) -> str:
    if summary and "Pick:" in summary:
        return summary.split("Pick:", 1)[1].strip()
    return ""


def _name_from_summary(summary: str | None) -> str | None:
    """A deleted model's name, from its pick summary ("The Banshee calls for ..."): the words before the verb.
    Names are "The X" or "The X Y"; good enough for a fallback label."""
    if not summary:
        return None
    words = summary.split(" // ", 1)[0].split()
    if len(words) >= 2 and words[0] == "The":
        return " ".join(words[:2])
    return None


def get_community_picks(day: str) -> dict:
    conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    try:
        rows = conn.execute(
            """SELECT p.game_id, p.home_team, p.away_team, p.home_score, p.away_score, p.bet_type,
                      p.summary, p.edge, p.unitsBet, p.unitsWon, p.w_l, p.modelId, m.modelName
               FROM modelPredictionsMM p
               LEFT JOIN modelDetailsMM m ON m.id = p.modelId
               WHERE p.datePredicted = ? AND p.modelId != ?""",
            (day, HOUSE_MODEL_ID),
        ).fetchall()
        first, last = conn.execute(
            "SELECT MIN(datePredicted), MAX(datePredicted) FROM modelPredictionsMM WHERE modelId != ?",
            (HOUSE_MODEL_ID,),
        ).fetchone()
        prev_day = conn.execute(
            "SELECT MAX(datePredicted) FROM modelPredictionsMM WHERE datePredicted < ? AND modelId != ?",
            (day, HOUSE_MODEL_ID),
        ).fetchone()[0]
        next_day = conn.execute(
            "SELECT MIN(datePredicted) FROM modelPredictionsMM WHERE datePredicted > ? AND modelId != ?",
            (day, HOUSE_MODEL_ID),
        ).fetchone()[0]
    finally:
        conn.close()

    groups: dict[tuple, dict] = {}
    sides: dict[tuple, set] = defaultdict(set)  # (game, bet_type) -> pick keys, to count models opposed
    for (game_id, home, away, home_score, away_score, bet_type, summary, edge, units_bet, units_won,
         w_l, model_id, model_name) in rows:
        pick = _pick_text(summary)
        if not pick:
            continue
        key = (game_id, bet_type, pick)
        g = groups.get(key)
        if g is None:
            g = groups[key] = {
                "game_id": game_id, "home": home, "away": away,
                "home_score": home_score, "away_score": away_score,
                "bet_type": bet_type, "pick": pick, "result": None, "models": [],
            }
        if w_l in ("w", "l", "p"):
            g["result"] = {"w": "win", "l": "loss", "p": "push"}[w_l]
        g["models"].append({
            "id": model_id,
            "name": model_name or _name_from_summary(summary) or f"Model {model_id}",
            "deleted": model_name is None,
            "edge": round(edge, 2) if edge is not None else None,
            "units": units_bet,
            "units_won": units_won,
        })
        sides[(game_id, bet_type)].add(key)

    picks = []
    for key, g in groups.items():
        g["models"].sort(key=lambda m: -(m["edge"] or 0))
        edges = [m["edge"] for m in g["models"] if m["edge"] is not None]
        g["n_models"] = len(g["models"])
        g["avg_edge"] = round(mean(edges), 2) if edges else None
        g["units"] = round(sum(m["units"] or 0 for m in g["models"]), 2)
        g["opposed"] = sum(len(groups[k]["models"]) for k in sides[(g["game_id"], g["bet_type"])] if k != key)
        picks.append(g)
    picks.sort(key=lambda g: (-g["n_models"], -(g["avg_edge"] or 0)))

    return {
        "date": day,
        "n_models": len({m["id"] for g in picks for m in g["models"]}),
        "picks": picks,
        "first_date": first,
        "last_date": last,
        "prev_date": prev_day,
        "next_date": next_day,
    }
