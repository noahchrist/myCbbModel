"""Sanity checks for the model engine (run from backend/ after build_training + calibrate):

  venv/bin/python scripts/check_engine.py

Exits non-zero if a check fails.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.engine import common, model, pricing, training  # noqa: E402
from app.engine.store import base_coefs  # noqa: E402

FAILS = []


def check(name, ok, detail=""):
    print(f"{'ok  ' if ok else 'FAIL'} {name}{'  ' + detail if detail else ''}")
    if not ok:
        FAILS.append(name)


def main():
    conn = common.master()
    train = training.load(conn, common.TRAIN_SOURCES).reset_index(drop=True)
    cur = training.load(conn, [f"kp{common.SEASON}"])
    cur = cur[cur.date >= common.BACKFILL_START].reset_index(drop=True)
    base = base_coefs(conn, "hybrid")
    check("base models stored", base is not None)

    # 1. pieces add up to the prediction (sliders at 5)
    comp = model.components(base, cur)
    for kind in ("spread", "total"):
        c = comp[kind]
        total = c["intercept"] + c["home"] + sum(c["cat"].values()) + (cur.lg_total.values if kind == "total" else 0)
        check(f"{kind}: intercept + home + categories = prediction", np.allclose(total, c["value"]))

    # 2. seeds: small, real differences
    preds = [model.components(model.fit(train, "hybrid", seed), cur)["spread"]["value"] for seed in range(5)]
    sd = float(np.mean(np.std(preds, axis=0)))
    check("seed spread sd 0.1-0.6 pts", 0.1 <= sd <= 0.6, f"{sd:.2f}")

    # 3. every slider, turned up, moves the spread toward the team better in that category
    for cat, d in common.CATEGORIES.items():
        if not d["tilt"]:
            continue
        up = model.components(base, cur, {cat: 10})["spread"]["value"]
        delta = up - comp["spread"]["value"]
        direction = model._tilt_dir(cur, cat)
        nz = np.abs(direction) > 1e-9
        ok = bool(np.all(np.sign(delta[nz]) == np.sign(direction[nz])))
        reach = float(np.mean(np.abs(delta)))
        check(f"slider {cat:11} up favours the better team", ok, f"mean move {reach:.2f} pts at 10")
    pace = model.components(base, cur, {"pace": 10})["total"]["value"] - comp["total"]["value"]
    tempo = (cur.h_adjTempo + cur.a_adjTempo).values
    check("pace up raises totals of fast matchups", bool(np.all(np.sign(pace[tempo != 0]) == np.sign(tempo[tempo != 0]))))

    # 4. pricing by hand: p 0.55 at -110 -> EV +5.0%, full Kelly 5.5%
    b = pricing.decimal(-110) - 1
    ev = 0.55 * b - 0.45
    check("EV at -110, p .55", abs(ev - 0.05) < 1e-9, f"{ev:+.4f}")
    check("Kelly at -110, p .55", abs(ev / b - 0.055) < 1e-9, f"{ev / b:.4f}")
    check("no-vig -110/-110 = 0.5", abs(pricing.no_vig(-110, -110) - 0.5) < 1e-12)
    zero = pricing.price_side(0.0, 105, -125, 0.03, 5)
    check("no edge = the market's chance, and never +EV", abs(zero["model_prob"] - zero["market_prob"]) < 1e-9 and zero["ev"] < 0,
          f"{zero['ev']:+.4f} at +105")
    grid = [(e, h, a) for e in np.arange(-6, 6.1, 0.5) for h, a in ((-110, -110), (105, -125), (-125, 105), (-102, -118))]
    cands = [pricing.candidates({"line_spread": 0.0, "spread_price_home": h, "spread_price_away": a}, float(e), None,
                                {"spread": 0.03, "total": 0.0}, {"trust": 5})[0] for e, h, a in grid]
    check("+EV sides always have the model's number on their side", all(c["edge"] > 0 for c in cands if c["ev"] > 0),
          f"{sum(c['ev'] > 0 for c in cands)} of {len(cands)} +EV")
    check("grade home -3.5 won by 4", pricing.grade("spread", "home", -3.5, -110, 1, 70, 66)[0] == "win")
    check("grade away +3.5 lost by 4", pricing.grade("spread", "away", 3.5, -110, 1, 70, 66)[0] == "loss")
    check("grade under 140 at 140 push", pricing.grade("total", "under", 140, -110, 1, 70, 70)[0] == "push")
    check("CLV home -5 closing -7 = +2", pricing.clv("spread", "home", -5, 0.5, -7, -110, -110)[0] == 2)
    check("CLV under 150 closing 147 = +3", pricing.clv("total", "under", 150, 0.5, 147, -110, -110)[0] == 3)

    # 5. reproduce the testing numbers: spread side vs morning line, CLV
    e = comp["spread"]["value"] + cur.line_spread.values
    res = cur.pt_diff.values + cur.line_spread.values
    m = (res != 0) & (e != 0)
    hit = float(np.mean(np.sign(e[m]) == np.sign(res[m])))
    move = -(cur.close_spread.values - cur.line_spread.values)     # + = market moved toward home
    mv = move != 0
    clv_hit = float(np.mean(np.sign(e[mv]) == np.sign(move[mv])))
    check("spread side vs morning line ~54%", 0.52 <= hit <= 0.57, f"{hit:.3f} (n={m.sum()})")
    check("CLV hit ~61%", 0.56 <= clv_hit <= 0.66, f"{clv_hit:.3f} (n={mv.sum()})")

    print(f"\n{len(FAILS)} failed" if FAILS else "\nall checks passed")
    sys.exit(1 if FAILS else 0)


if __name__ == "__main__":
    main()
