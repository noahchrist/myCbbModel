"""Grade picks: closing line + CLV once a game tips, result + units once it has a final score
(void, 0 units, if it still has none 3 days after tip).

  venv/bin/python -m app.engine.grade      (from backend/; run_odds.sh runs it every 15 min)

Reads collect.db (read-only), writes master.db model_picks. Cheap: only ungraded picks.
"""
import sys
from datetime import datetime, timedelta

from . import markets as mk
from . import pricing
from .common import TS, collect, master, utc_now
from .store import ensure_schema

VOID_AFTER = timedelta(days=3)   # no final score this long after tip: the pick is void (0 units)


def close_values(r, c):
    """(close_line, close_price, clv_pts, clv_prob) of pick r at the closing market c, or None."""
    if r["bet_type"] == "spread" and c["spread"] is not None:
        home = r["side"] == "home"
        line = c["spread"] if home else -c["spread"]
        price, other = ((c["spread_price_home"], c["spread_price_away"]) if home
                        else (c["spread_price_away"], c["spread_price_home"]))
    elif r["bet_type"] == "total" and c["total"] is not None:
        line = c["total"]
        price, other = ((c["over_price"], c["under_price"]) if r["side"] == "over"
                        else (c["under_price"], c["over_price"]))
    else:
        return None
    pts, prob = pricing.clv(r["bet_type"], r["side"], r["line"], r["market_prob"], line, price, other)
    return line, price, pts, prob


def grade(mconn, cconn, now=None):
    now = now or utc_now()
    rows = mconn.execute("""SELECT id, game_id, bet_type, side, line, price, market_prob, stake, close_line
                            FROM model_picks WHERE graded_at IS NULL""").fetchall()
    if not rows:
        return 0, 0
    ids = sorted({r["game_id"] for r in rows})
    games = {}
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        for g in cconn.execute(f"""SELECT game_id, commence_time_utc, home_score, away_score FROM games
                                   WHERE game_id IN ({','.join('?' * len(chunk))})""", chunk):
            games[g["game_id"]] = g
    tipped = [(gid, g["commence_time_utc"]) for gid, g in games.items() if g["commence_time_utc"] <= now]
    need_close = {r["game_id"] for r in rows if r["close_line"] is None}
    closes = mk.markets(cconn, [t for t in tipped if t[0] in need_close])
    n_close = n_final = 0
    for r in rows:
        g = games.get(r["game_id"])
        if g is None or g["commence_time_utc"] > now:
            continue
        sets, vals = [], []
        if r["close_line"] is None and r["game_id"] in closes:
            cv = close_values(r, closes[r["game_id"]]["close"])
            if cv:
                sets += ["close_line = ?", "close_price = ?", "clv_pts = ?", "clv_prob = ?"]
                vals += cv
                n_close += 1
        if g["home_score"] is not None and g["away_score"] is not None:
            res, units = pricing.grade(r["bet_type"], r["side"], r["line"], r["price"], r["stake"],
                                       g["home_score"], g["away_score"])
            sets += ["home_score = ?", "away_score = ?", "result = ?", "units = ?", "graded_at = ?"]
            vals += [g["home_score"], g["away_score"], res, units, now]
            n_final += 1
        elif datetime.strptime(now, TS) - datetime.strptime(g["commence_time_utc"], TS) > VOID_AFTER:
            sets += ["result = 'void'", "units = 0", "graded_at = ?"]
            vals += [now]
            n_final += 1
        if sets:
            mconn.execute(f"UPDATE model_picks SET {', '.join(sets)} WHERE id = ?", vals + [r["id"]])
    mconn.commit()
    return n_close, n_final


def main():
    ensure_schema()
    mconn, cconn = master(), collect()
    try:
        n_close, n_final = grade(mconn, cconn)
        print(f"{utc_now()} grade: {n_close} closing lines, {n_final} results")
    except Exception as e:  # noqa: BLE001  (cron: report, exit non-zero)
        print(f"{utc_now()} grade failed: {e!r}", file=sys.stderr)
        sys.exit(1)
    finally:
        mconn.close(); cconn.close()


if __name__ == "__main__":
    main()
