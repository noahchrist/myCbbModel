"""Probabilities, EV, Kelly stake, pick selection.

P(side covers) = Phi(Phi^-1(market) + k * trust * edge): the market's own chance for the side (its price
against the other side's, vig removed), moved by the edge = the model's number minus the market's in the
side's direction (points). With no edge the model agrees with the price, so the bet loses the vig and a
+EV side is always the one the model's number favours. k comes from calibrate.py (conservative: fit minus
one standard error), so a bet has to be +EV even on the cautious estimate. trust is the market-trust
slider (0.5x-1.5x).
EV is per unit staked at the side's actual price; stake = Kelly fraction x full Kelly x 100 units.
"""
import math
from statistics import NormalDist

from .common import BANKROLL, DEFAULT_PRICE, MAX_STAKE, RISK

SIGMA = {"spread": 11.0, "total": 15.0}   # pts -> probability for CLV (normal sd of the outcome)


def phi(x):
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


phi_inv = NormalDist().inv_cdf


def decimal(american):
    a = american if american is not None and abs(american) >= 100 else DEFAULT_PRICE
    return 1 + (a / 100.0 if a > 0 else 100.0 / -a)


def implied(american):
    return 1.0 / decimal(american)


def no_vig(price_a, price_b):
    """No-vig probability of side a from the two prices."""
    pa, pb = implied(price_a), implied(price_b)
    return pa / (pa + pb)


def trust_mult(trust):
    return 0.5 + float(trust) / 10.0


def price_side(edge, price, other_price, k, trust, cap=None):
    """edge in pts toward this side (capped at +/-cap for the probability). Returns market_prob,
    model_prob, ev, full Kelly fraction."""
    e = max(-cap, min(cap, edge)) if cap else edge
    market = no_vig(price, other_price)
    p = phi(phi_inv(market) + k * trust_mult(trust) * e)
    b = decimal(price) - 1
    ev = p * b - (1 - p)
    return {"market_prob": market, "model_prob": p, "ev": ev,
            "kelly": max(ev / b, 0.0) if b > 0 else 0.0}


def stake(kelly_full, risk):
    return round(min(RISK[risk]["kelly"] * kelly_full * BANKROLL, MAX_STAKE), 2)


def candidates(game, pred_margin, pred_total, k, settings):
    """Both sides of both markets for one game, priced; the better side per market.
    game: line_spread (home side), spread_price_home/away, line_total, over/under_price.
    pred_margin = predicted home - away in the same orientation as the line."""
    out = []
    if game.get("line_spread") is not None and pred_margin is not None:
        e_home = pred_margin + game["line_spread"]      # model margin minus market margin
        sides = [("home", e_home, game["spread_price_home"], game["spread_price_away"]),
                 ("away", -e_home, game["spread_price_away"], game["spread_price_home"])]
        best = max((dict(price_side(e, p, o, k["spread"], settings["trust"], k.get("spread_cap")), side=s, edge=e, price=p)
                    for s, e, p, o in sides), key=lambda x: x["ev"])
        best.update(bet_type="spread", line=game["line_spread"] if best["side"] == "home" else -game["line_spread"],
                    model_value=pred_margin)
        out.append(best)
    if game.get("line_total") is not None and pred_total is not None:
        e_over = pred_total - game["line_total"]
        sides = [("over", e_over, game["over_price"], game["under_price"]),
                 ("under", -e_over, game["under_price"], game["over_price"])]
        best = max((dict(price_side(e, p, o, k["total"], settings["trust"], k.get("total_cap")), side=s, edge=e, price=p)
                    for s, e, p, o in sides), key=lambda x: x["ev"])
        best.update(bet_type="total", line=game["line_total"], model_value=pred_total)
        out.append(best)
    return out


def select(cands, settings):
    """Keep +EV candidates above the preset's minimum, best EV first, at most max_picks."""
    r = RISK[settings.get("risk", "moderate")]
    keep = [c for c in cands if c["ev"] > 0 and c["ev"] >= r["min_ev"]]
    keep.sort(key=lambda c: c["ev"], reverse=True)
    keep = keep[: r["max_picks"]]
    for c in keep:
        c["stake"] = stake(c["kelly"], settings.get("risk", "moderate"))
    return [c for c in keep if c["stake"] > 0]


def grade(bet_type, side, line, price, stake_u, home_score, away_score):
    """-> (result, units). line is from the side's point of view for spreads."""
    if bet_type == "spread":
        margin = home_score - away_score if side == "home" else away_score - home_score
        x = margin + line
    else:
        tot = home_score + away_score
        x = tot - line if side == "over" else line - tot
    if x > 0:
        return "win", round(stake_u * (decimal(price) - 1), 3)
    if x < 0:
        return "loss", -stake_u
    return "push", 0.0


def clv(bet_type, side, line, market_prob, close_line, close_price, close_other):
    """Closing line value: points gained vs the close in the bet's direction, and the same in
    probability (close no-vig probability at our number minus the no-vig probability at the pick)."""
    if close_line is None:
        return None, None
    if bet_type == "spread":
        pts = line - close_line                       # both from the side's point of view
    else:
        pts = (close_line - line) if side == "over" else (line - close_line)
    p_close = no_vig(close_price, close_other) + pts * 0.3989 / SIGMA[bet_type]
    return round(pts, 2), round(p_close - market_prob, 4)
