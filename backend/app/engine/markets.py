"""Consensus lines and prices from collect.db `odds_lines`, as they stood at a given time.

Each book's quote at time T = its latest line pulled at or before T (odds_lines stores a row only
when a book's line changes). The consensus line is the number most books are on (pregame's
`_common_line`); its price is the median price among the books on that number.
The morning line is T = 13:00 UTC on the pick day; if a book had no line yet, its first line
after T (still before tip) counts. The close is each book's last pre-game line (`_load_lines`
decides which rows are pre-game).
"""
from statistics import median

from ..pregame import _common_line, _load_lines
from .common import DEFAULT_PRICE


def _quote(rows, field, cutoff):
    pre = [r for r in rows if r[field] is not None]   # _load_lines returns pre-game quotes only
    if not pre:
        return None
    if cutoff is None:
        return pre[-1]
    before = [r for r in pre if r["pulled_at"] <= cutoff]
    return before[-1] if before else pre[0]


def _consensus(books, cutoff):
    out = {"spread": None, "spread_price_home": None, "spread_price_away": None,
           "total": None, "over_price": None, "under_price": None, "n_books": 0}
    sq = [q for q in (_quote(r, "home_spread", cutoff) for r in books.values()) if q]
    tq = [q for q in (_quote(r, "over", cutoff) for r in books.values()) if q]
    out["n_books"] = max(len(sq), len(tq))
    if sq:
        line = _common_line([q["home_spread"] for q in sq])
        on = [q for q in sq if q["home_spread"] == line]
        out["spread"] = line
        out["spread_price_home"] = _med([q["home_spreadPrice"] for q in on])
        out["spread_price_away"] = _med([q["away_spreadPrice"] for q in on])
    if tq:
        line = _common_line([q["over"] for q in tq])
        on = [q for q in tq if q["over"] == line]
        out["total"] = line
        out["over_price"] = _med([q["overPrice"] for q in on])
        out["under_price"] = _med([q["underPrice"] for q in on])
    return out


def _med(prices):
    """Median price, taken in implied-probability space (a plain median of -110 and +110 is 0)."""
    p = [x for x in prices if x is not None and abs(x) >= 100]
    if not p:
        return DEFAULT_PRICE
    q = median(100 / (x + 100) if x > 0 else -x / (-x + 100) for x in p)
    return int(round(-100 * q / (1 - q))) if q >= 0.5 else int(round(100 * (1 - q) / q))


def markets(conn, games, cutoff_for=None):
    """{game_id: {"morning": {...}, "close": {...}}} for games = [(game_id, commence_time_utc)].
    cutoff_for(game_id) -> the pick time for that game (None = latest line before tip)."""
    tips = dict(games)
    lines = _load_lines(conn, tips)
    out = {}
    for gid, books in lines.items():
        cutoff = cutoff_for(gid) if cutoff_for else None
        out[gid] = {"morning": _consensus(books, cutoff), "close": _consensus(books, None)}
    return out
