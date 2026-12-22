"""Features, fit, predict with sliders, explain.

Spread model: margin (home - away) ~ site + the 23 home-away stat differences + two nonlinear
terms in the efficiency gap (em = adjOffEff + adjDefEff difference: em*|em| and em^3). Margins grow
faster than linearly in mismatches; without them the model ran ~10% flatter than the line in 25+ pt
games and took the underdog in nearly all of them (study 2026-12-21: same skill last season, more
this season, ~1/3 fewer big-dog picks). A blanket stretch to the market's scale was tested and
dropped: it fit this season but cost a quarter of last season's skill.
Total model:  (total - league-average total) ~ site + the 23 home+away sums + tempo x efficiency.
Both are ridge (alpha 100) with an intercept, trained with the base model's mix of sample weights
on a random 80% of the rows chosen by the model's seed. Coefficients are stored as JSON.

A prediction splits exactly into intercept + home court + one contribution per category (the
model's learned weights). Sliders (0-10, 5 = neutral) then add a tilt per category toward the team
that is better at it: ((s - 5) / 5) * R_c * mean(home - away z of the category's tilt stats),
R_c = 0.2 * |learned pts per SD| for offense / defense, 0.5 pt for the others. That moves a
widely-spread model's margins ~1 pt on average: study 2026-12-21, the old reach (0.5x learned,
1 pt floor, ~2.2 pts) let sliders drive most picks and cost ~4 pts ROI and half the CLV of the
same model at all 5s; ~1 pt kept models distinct (~60% of picks shared with an all-5 twin) for a
small cost. Prod's old x0.9-1.1 multipliers were ~0.5 pt. A slider never scales a learned
weight, so turning one up can't make the model fade the better team (shooting stats carry
negative learned weights once efficiency is in the model). For totals only Pace acts.
"""
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge

from .common import (BASES, CAT_KEYS, CATEGORIES, RECENT_SOURCE, RIDGE_ALPHA, STAT_CATEGORY, STATS,
                     SUBSAMPLE, utc_now)

SPREAD_FEATURES = ["site"] + STATS + ["em_sq", "em_cu"]
NONLINEAR = ("em_sq", "em_cu")      # split between offense and defense by each side's share of em
OFFDEF_REACH = 0.2    # slider reach: share of the learned pts per SD (offense / defense)
OTHER_REACH = 0.5     # slider reach in pts per SD for every other spread category
TOTAL_FEATURES = ["site"] + STATS + ["tempo_x_off", "tempo_x_def"]
FEATURE_CATEGORY = dict(STAT_CATEGORY, tempo_x_off="pace", tempo_x_def="pace")


def features(df, kind):
    X = pd.DataFrame({"site": df["site"].astype(float).values}, index=df.index)
    for s in STATS:
        h, a = df[f"h_{s}"].astype(float), df[f"a_{s}"].astype(float)
        X[s] = h - a if kind == "spread" else h + a
    if kind == "spread":
        em = X["adjOffEff"] + X["adjDefEff"]
        X["em_sq"] = em * em.abs()
        X["em_cu"] = em ** 3
    if kind == "total":
        tempo = df["h_adjTempo"].astype(float) + df["a_adjTempo"].astype(float)
        X["tempo_x_off"] = tempo * (df["h_adjOffEff"].astype(float) + df["a_adjOffEff"].astype(float))
        X["tempo_x_def"] = tempo * (df["h_adjDefEff"].astype(float) + df["a_adjDefEff"].astype(float))
    return X[SPREAD_FEATURES if kind == "spread" else TOTAL_FEATURES]


def target(df, kind):
    if kind == "spread":
        return df["pt_diff"].astype(float).values
    return (df["pt_total"] - df["lg_total"]).astype(float).values


def mix_weights(df, share):
    """Sample weights giving last season `share` of the total weight and history the rest."""
    recent = (df["source"] == RECENT_SOURCE).values
    nr, nh = recent.sum(), (~recent).sum()
    w = np.where(recent, share / max(nr, 1), (1 - share) / max(nh, 1))
    return w * len(w) / w.sum()


def _reach(coef):
    """R_c per category for the spread tilt (pts per SD at a slider extreme)."""
    out = {}
    for c, d in CATEGORIES.items():
        if d["tilt"]:
            out[c] = (OFFDEF_REACH * abs(sum(coef[s] for s in d["tilt"])) if c in ("offense", "defense")
                      else OTHER_REACH)
    return out


def fit(train, base, seed=None):
    """Fit both targets for a base model. seed=None = the full training set (the base fit)."""
    share, hist = BASES[base]["share"], BASES[base]["history"]
    df = train[train["source"].isin([RECENT_SOURCE] + ([hist] if hist and share < 1.0 else []))]
    df = df.reset_index(drop=True)
    if seed is not None:
        keep = np.random.default_rng(seed).random(len(df)) < SUBSAMPLE
        df = df[keep].reset_index(drop=True)
    w = mix_weights(df, share)
    out = {"base": base, "seed": seed, "n_train": int(len(df)), "trained_at": utc_now()}
    for kind in ("spread", "total"):
        X = features(df, kind)
        m = Ridge(alpha=RIDGE_ALPHA, fit_intercept=True).fit(X.values, target(df, kind), sample_weight=w)
        coef = dict(zip(X.columns, (round(float(v), 6) for v in m.coef_)))
        out[kind] = {"features": list(X.columns), "coef": coef, "intercept": round(float(m.intercept_), 6)}
    out["spread"]["reach"] = _reach(out["spread"]["coef"])
    t = out["total"]["coef"]
    out["total"]["reach"] = {"pace": max(abs(t["adjTempo"]) * 2, 1.0)}
    return out


def _tilt_dir(df, cat):
    stats = CATEGORIES[cat]["tilt"]
    return np.mean([df[f"h_{s}"].astype(float).values - df[f"a_{s}"].astype(float).values
                    for s in stats], axis=0)


def components(coefs, df, sliders=None):
    """Per-game pieces of both predictions, in the rows' orientation (true home first).
    Returns {"spread": {...}, "total": {...}} where each has intercept, home, cat (learned
    contribution per category), tilt (slider tilt per category), value (the prediction;
    total includes the league average)."""
    sliders = sliders or {}
    out = {}
    for kind in ("spread", "total"):
        m = coefs[kind]
        X = features(df, kind)
        cat = {c: np.zeros(len(df)) for c in CAT_KEYS}
        if kind == "spread":
            d_off, d_def = X["adjOffEff"].values, X["adjDefEff"].values
            em = d_off + d_def
            with np.errstate(divide="ignore", invalid="ignore"):
                off_share = np.where(em != 0, d_off / em, 0.5)
        for f in m["features"]:
            if f == "site":
                continue
            v = m["coef"][f] * X[f].values
            if f in NONLINEAR:
                cat["offense"] += v * off_share
                cat["defense"] += v * (1 - off_share)
            else:
                cat[FEATURE_CATEGORY[f]] += v
        home = m["coef"]["site"] * X["site"].values
        tilt = {c: np.zeros(len(df)) for c in CAT_KEYS}
        for c, r in m.get("reach", {}).items():
            s = float(sliders.get(c, 5))
            if s == 5:
                continue
            if kind == "spread":
                d = _tilt_dir(df, c)
            else:   # pace: fast matchups push the total up
                d = (df["h_adjTempo"].astype(float).values + df["a_adjTempo"].astype(float).values) / 2
            tilt[c] = (s - 5) / 5 * r * d
        value = m["intercept"] + home + sum(cat.values()) + sum(tilt.values())
        if kind == "total":
            value = value + df["lg_total"].astype(float).values
        out[kind] = {"intercept": m["intercept"], "home": home, "cat": cat, "tilt": tilt, "value": value}
    return out


def explain(comp, kind, i, side_sign, sliders, ranks=None, top=3):
    """Top categories pushing game i toward the pick. side_sign = +1 for the (true) home side or
    the over, -1 for the away side or the under. ranks: {cat: (home_rank, away_rank)}."""
    c = comp[kind]
    rows = []
    for k in CAT_KEYS:
        pts = side_sign * (c["cat"][k][i] + c["tilt"][k][i])
        rows.append((pts, k))
    rows.sort(reverse=True)
    out = []
    for pts, k in rows[:top]:
        if pts <= 0.05:
            break
        tilt = side_sign * c["tilt"][k][i]
        item = {"cat": k, "label": CATEGORIES[k]["label"], "pts": round(float(pts), 2),
                "slider": int(sliders.get(k, 5)), "boosted": bool(tilt > 0.05)}
        if ranks and k in ranks:
            item["stat"] = CATEGORIES[k]["lead"]
            item["home_rank"], item["away_rank"] = ranks[k]
        out.append(item)
    return out
