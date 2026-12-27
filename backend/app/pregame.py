"""Games tab: the daily slate and the pregame analysis for one game, read from collect.db.

Times are stored and returned in UTC (`YYYY-MM-DDTHH:MM:SSZ`); the frontend shows them in US Central.
A slate "day" is a Central-time calendar day.

Definitions used throughout:
- A book's line for a game = its latest quote (the closing line once the game has tipped).
- The consensus line = the line most books are on (ties: nearest the median). Line movement shows FanDuel and
  DraftKings themselves: a mean over all books jumps whenever another book posts its first line.
- Spreads are stored from the home team's side (home -7.5 = home favoured by 7.5).
- "Last 10" = last 10 games with a line and a final score. The feed only has games that books
  listed, so games against non-D1 teams are missing.
- KenPom after a game = the next morning's snapshot (snapshot taken the day after `game_date_et`).
"""
import sqlite3
from bisect import bisect_right
from datetime import date as date_cls, datetime, timedelta, timezone
from statistics import mean, median
from zoneinfo import ZoneInfo

from .paths import COLLECT_DB_PATH
from .team_names import display_name

CENTRAL = ZoneInfo("America/Chicago")
TS = "%Y-%m-%dT%H:%M:%SZ"
N_RECENT = 10

BOOK_NAMES = {
    "fanduel": "FanDuel", "draftkings": "DraftKings", "betmgm": "BetMGM", "betrivers": "BetRivers",
    "betonlineag": "BetOnline", "lowvig": "LowVig", "hardrockbet": "Hard Rock", "circasports": "Circa",
}
MOVEMENT_BOOKS = ["fanduel", "draftkings"]

# KenPom comparison table: (column, label, group, direction).
# direction 1 = higher is better, -1 = lower is better, 0 = neither (not shaded).
# defRebPct is the opponents' offensive rebound % (league average ~32), so lower is better.
KP_STATS = [
    ("adjEM", "ovr. efficiency", "General", 1),
    ("adjOffEff", "off. efficiency", "General", 1),
    ("adjDefEff", "def. efficiency", "General", -1),
    ("adjTempo", "tempo", "General", 0),
    ("aplOff", "off. poss. length", "General", 0),
    ("aplDef", "def. poss. length", "General", 0),
    ("effFgPct", "effective fg %", "Offense", 1),
    ("trnvrPct", "turnover %", "Offense", -1),
    ("offRebPct", "off. rebound %", "Offense", 1),
    ("ftRate", "ft rate", "Offense", 1),
    ("threesPct", "3p %", "Offense", 1),
    ("defEffFgPct", "opp. effective fg %", "Defense", -1),
    ("defRebPct", "opp. off. rebound %", "Defense", -1),
    ("defFtRate", "opp. ft rate", "Defense", -1),
    ("oppThreesPct", "opp. 3p%", "Defense", -1),
    ("effHeight", "height", "Intangibles", 1),  # inches vs the D1 average, frontcourt-weighted
    ("expRtg", "experience", "Intangibles", 1),           # minutes-weighted years of D1 experience
]
# Rank order for unshaded stats (default: highest first). Possession length ranks shortest first, as KenPom does.
NEUTRAL_RANK_ORDER = {"aplOff": -1, "aplDef": -1}
_KP_COLS = sorted({c for c, *_ in KP_STATS} - {"adjEM"} | {"adjOffEff", "adjDefEff"})


class NotFound(Exception):
    pass


# ---------------------------------------------------------------- helpers

def _connect():
    conn = sqlite3.connect(COLLECT_DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only = 1")  # the API never writes collect.db
    return conn


def _parse_ts(s):
    return datetime.strptime(s, TS).replace(tzinfo=timezone.utc)


def _utc_now():
    return datetime.now(timezone.utc).replace(microsecond=0)


def today_central():
    return datetime.now(CENTRAL).date().isoformat()


def parse_day(s):
    """YYYY-MM-DD from a request -> date; ValueError if it isn't one or is outside 2000-2100 (day arithmetic
    and time zones overflow at the ends of the calendar)."""
    d = date_cls.fromisoformat(s)
    if d.isoformat() != s or not 2000 <= d.year <= 2100:
        raise ValueError(s)
    return d


def central_day_bounds(day):
    """UTC [start, end) of a Central-time calendar day, as stored-timestamp strings."""
    d = date_cls.fromisoformat(day)
    start = datetime(d.year, d.month, d.day, tzinfo=CENTRAL)
    nxt = d + timedelta(days=1)
    end = datetime(nxt.year, nxt.month, nxt.day, tzinfo=CENTRAL)  # DST-safe: next local midnight
    return start.astimezone(timezone.utc).strftime(TS), end.astimezone(timezone.utc).strftime(TS)


def _central_date(ts):
    return _parse_ts(ts).astimezone(CENTRAL).date().isoformat()


def _r(x, nd=2):
    return None if x is None else round(x, nd)


# ---------------------------------------------------------------- odds lines

def _drop_sign_flips(rows):
    """One book's rows in time order. A spread whose sign disagrees with the quotes on both sides
    of it (seen once from DraftKings: -36.5, +36.5, -36.5) is a feed glitch: replace it with the
    previous quote."""
    spreads = [r["home_spread"] for r in rows]
    for i, r in enumerate(rows):
        s = r["home_spread"]
        if s is None or abs(s) < 3:
            continue
        prev = next((x for x in reversed(spreads[:i]) if x is not None), None)
        nxt = next((x for x in spreads[i + 1:] if x is not None), None)
        neighbours = [x for x in (prev, nxt) if x is not None]
        if neighbours and all(x * s < 0 and abs(x - s) > 5 for x in neighbours):
            r["home_spread"] = prev
    return rows


def _load_lines(conn, game_ids):
    """{game_id: {book: [row, ...] in time order}} for the given games, pre-game quotes only: pulled
    before tip, or pulled just after it but last set by the book before it (the 15-minute job often
    stores the closing quote a second or two after tip). Tip times can move after a row is stored, so
    this is checked against the final one."""
    game_ids = list(game_ids)
    if not game_ids:
        return {}
    marks = ",".join("?" * len(game_ids))
    rows = conn.execute(
        f"""SELECT o.game_id, o.book, o.pulled_at, o.home_spread, o.home_spreadPrice, o.away_spreadPrice,
                   o."over", o.overPrice, o.underPrice
            FROM odds_lines o JOIN games g ON g.game_id = o.game_id
            WHERE o.game_id IN ({marks})
              AND (o.pulled_at < g.commence_time_utc OR o.last_update <= g.commence_time_utc)
            ORDER BY o.game_id, o.book, o.pulled_at""",
        game_ids,
    )
    out = {}
    for r in rows:
        out.setdefault(r["game_id"], {}).setdefault(r["book"], []).append(dict(r))
    for books in out.values():
        for b in books:
            _drop_sign_flips(books[b])
    return out


def _last_quote(rows, field):
    return next((r for r in reversed(rows) if r[field] is not None), None)


def _first_quote(rows, field):
    return next((r for r in rows if r[field] is not None), None)


def _common_line(values):
    """The line most books are on; a tie goes to the value nearest the median. Always a real
    posted number (a plain median of 4 books can land on -8.75)."""
    if not values:
        return None
    counts = {v: values.count(v) for v in set(values)}
    top = max(counts.values())
    mid = median(values)
    return min((v for v, c in counts.items() if c == top), key=lambda v: (abs(v - mid), v))


def _consensus(books):
    """Consensus of each book's latest spread and total (see _common_line)."""
    spreads = [q["home_spread"] for q in (_last_quote(rows, "home_spread") for rows in books.values()) if q]
    totals = [q["over"] for q in (_last_quote(rows, "over") for rows in books.values()) if q]
    return {
        "spread": _common_line(spreads),
        "total": _common_line(totals),
        "n_books": max(len(spreads), len(totals)),
    }


def _book_table(books):
    out = []
    order = list(BOOK_NAMES)
    for book in sorted(books, key=lambda b: order.index(b) if b in order else 99):
        rows = books[book]
        cs, ct = _last_quote(rows, "home_spread"), _last_quote(rows, "over")
        os_, ot = _first_quote(rows, "home_spread"), _first_quote(rows, "over")
        out.append({
            "book": book,
            "name": BOOK_NAMES.get(book, book),
            "open_spread": os_ and os_["home_spread"],
            "spread": cs and cs["home_spread"],
            "home_spread_price": cs and cs["home_spreadPrice"],
            "away_spread_price": cs and cs["away_spreadPrice"],
            "open_total": ot and ot["over"],
            "total": ct and ct["over"],
            "over_price": ct and ct["overPrice"],
            "under_price": ct and ct["underPrice"],
            "updated": rows[-1]["pulled_at"],
        })
    return out


def _movement(books, end_ts):
    """Step series of FanDuel's and DraftKings' home spread and total. Rows are change-only, so each point
    holds until the next one; a book that takes the game off the board keeps its last line."""
    events = sorted(((r["pulled_at"], book, r) for book in MOVEMENT_BOOKS for r in books.get(book, [])),
                    key=lambda e: e[:2])
    now = {f"{b}_{m}": None for b in MOVEMENT_BOOKS for m in ("spread", "total")}
    points = []
    for t, book, r in events:
        for m, field in (("spread", "home_spread"), ("total", "over")):
            if r[field] is not None:
                now[f"{book}_{m}"] = r[field]
        if points and points[-1]["t"] == t:
            points[-1] = {"t": t, **now}
        elif any(v is not None for v in now.values()):
            points.append({"t": t, **now})
    if points and end_ts > points[-1]["t"]:
        points.append({**points[-1], "t": end_ts})  # carry the last quote to tip (or now)
    return points


# ---------------------------------------------------------------- KenPom

def _snapshot_dates(conn, season):
    return [r[0] for r in conn.execute(
        "SELECT DISTINCT snapshot_date FROM kenpom_raw WHERE season = ? ORDER BY 1", (season,))]


def _snapshot_for_day(snaps, day):
    """Latest snapshot taken on or before `day` (the morning's numbers); else the earliest one."""
    i = bisect_right(snaps, day)
    return snaps[i - 1] if i else (snaps[0] if snaps else None)


def _snapshot_after_game(snaps, game_date):
    """First snapshot taken after the game day: the first numbers that include the game."""
    i = bisect_right(snaps, game_date)
    return snaps[i] if i < len(snaps) else None


def _kenpom(conn, season, snapshot_date):
    """{kpid: {team, data_through, stat: value, ...}} for one snapshot, plus adjEM."""
    cols = ", ".join(_KP_COLS)
    out = {}
    for r in conn.execute(
        f"SELECT kpid, team, data_through, {cols} FROM kenpom_raw WHERE season = ? AND snapshot_date = ?",
        (season, snapshot_date),
    ):
        d = dict(r)
        if d["adjOffEff"] is not None and d["adjDefEff"] is not None:
            d["adjEM"] = d["adjOffEff"] - d["adjDefEff"]
        else:
            d["adjEM"] = None
        out[d["kpid"]] = d
    return out


def _rank_pct(values, direction):
    """{kpid: value} -> {kpid: (rank, percentile)}. Rank 1 = best; percentile 100 = best.
    Neutral stats (direction 0) rank highest-first."""
    d = direction or 1
    vals = sorted((d * v, k) for k, v in values.items() if v is not None)
    keys = [x for x, _ in vals]
    n = len(keys)
    out = {}
    for x, k in vals:
        worse = bisect_right(keys, x - 1e-9)
        better = n - bisect_right(keys, x + 1e-9)
        out[k] = (better + 1, round(100 * worse / (n - 1), 1) if n > 1 else 50.0)
    return out


def _ap_polls(conn, season):
    """The season's AP Top 25 polls, oldest first: [(poll_date, {kpid: rank})].
    Empty if collect.db has no polls table yet (it's created by the ETL's 15_polls_snapshot)."""
    try:
        rows = conn.execute(
            "SELECT poll_date, kpid, rank FROM polls WHERE season = ? AND poll = 'ap' "
            "AND rank IS NOT NULL AND kpid IS NOT NULL ORDER BY poll_date", (season,)).fetchall()
    except sqlite3.OperationalError:
        return []
    polls = {}
    for poll_date, kpid, rank in rows:
        polls.setdefault(poll_date, {})[kpid] = rank
    return sorted(polls.items())


def _ap_at(polls, ts):
    """kpid -> AP rank in the latest poll released before `ts` (UTC timestamp string)."""
    i = bisect_right([d for d, _ in polls], ts)
    return polls[i - 1][1] if i else {}


# ---------------------------------------------------------------- games

def _team_name(kp, kpid, fallback):
    t = kp.get(kpid) if kpid is not None else None
    return display_name(kpid, t["team"] if t and t.get("team") else fallback)


def _status(g, now_ts):
    """final | upcoming | live (tipped < 3 h ago) | pending (should be over; scores load daily at
    12:05 UTC) | unscored (no score 36 h after tip: postponed, or a duplicate listing)."""
    if g["is_completed"] and g["home_score"] is not None:
        return "final"
    if g["commence_time_utc"] > now_ts:
        return "upcoming"
    tip = _parse_ts(g["commence_time_utc"])
    age = _parse_ts(now_ts) - tip
    return "live" if age < timedelta(hours=3) else "pending" if age < timedelta(hours=36) else "unscored"


def _result(g, spread, total):
    """Home-side result of a final game against a line (spread from the home side)."""
    if g["home_score"] is None:
        return None
    margin = g["home_score"] - g["away_score"]
    pts = g["home_score"] + g["away_score"]
    cover = None if spread is None else margin + spread
    over = None if total is None else pts - total
    return {
        "margin": margin,
        "total": pts,
        "cover": None if cover is None else ("home" if cover > 0 else "away" if cover < 0 else "push"),
        "ou": None if over is None else ("over" if over > 0 else "under" if over < 0 else "push"),
    }


def _summary(g, kp, ranks, books, now_ts):
    cons = _consensus(books)
    side = lambda s: {
        "kpid": g[f"{s}_kpid"],
        "name": _team_name(kp, g[f"{s}_kpid"], g[f"{s}_team"]),
        "full_name": g[f"{s}_team"],
        "ap_rank": ranks.get(g[f"{s}_kpid"]),  # AP Top 25 at tip (None = unranked)
        "score": g[f"{s}_score"],
    }
    fd = books.get("fanduel", [])
    fdq = _last_quote(fd, "home_spread")
    return {
        "game_id": g["game_id"],
        "commence_time": g["commence_time_utc"],
        "status": _status(g, now_ts),
        "away": side("away"),
        "home": side("home"),
        "spread": cons["spread"],
        "total": cons["total"],
        "n_books": cons["n_books"],
        "fanduel_spread": fdq and fdq["home_spread"],
        "result": _result(g, cons["spread"], cons["total"]),
    }


ESPN_DAYS_AHEAD = 2   # 14_espn_schedule.py stores today (US Eastern) + this many days


def day_state(conn, day):
    """Why a day may have nothing to show. 'games': it has listed games; 'none': there are none (a past day,
    the off-season, or ESPN's stored schedule has no game between two D1 teams); 'unknown': can't tell yet
    (games are scheduled but no book has posted them, or the day is past ESPN's stored schedule)."""
    start, end = central_day_bounds(day)
    if conn.execute("SELECT 1 FROM games WHERE commence_time_utc >= ? AND commence_time_utc < ? LIMIT 1",
                    (start, end)).fetchone():
        return "games"
    if day < today_central() or "04-15" <= day[5:] < "11-01":
        return "none"
    try:
        d1 = conn.execute("""SELECT 1 FROM espn_schedule WHERE game_date = ? AND home_kpid IS NOT NULL
                             AND away_kpid IS NOT NULL LIMIT 1""", (day,)).fetchone()
        run = conn.execute("""SELECT started_at FROM etl_runs WHERE script = '14_espn_schedule' AND status = 'ok'
                              ORDER BY run_id DESC LIMIT 1""").fetchone()
    except sqlite3.OperationalError:   # no schedule table yet
        return "unknown"
    if d1 or not run:
        return "unknown"
    covered = _parse_ts(run[0]).astimezone(ZoneInfo("America/New_York")).date() + timedelta(days=ESPN_DAYS_AHEAD)
    return "none" if day <= covered.isoformat() else "unknown"


def _updated_at(conn):
    """When the odds job (every 15 minutes) last finished without an error."""
    r = conn.execute("""SELECT finished_at FROM etl_runs WHERE script = '20_odds_snapshot' AND status = 'ok'
                        ORDER BY run_id DESC LIMIT 1""").fetchone()
    return r and r[0]


def get_day_state(day):
    with _connect() as conn:
        return day_state(conn, day)


def get_slate(day):
    """All games tipping on a Central-time day, in tip order, with the consensus line."""
    start, end = central_day_bounds(day)
    now_ts = _utc_now().strftime(TS)
    with _connect() as conn:
        games = [dict(r) for r in conn.execute(
            "SELECT * FROM games WHERE commence_time_utc >= ? AND commence_time_utc < ? "
            "ORDER BY commence_time_utc, home_team", (start, end))]
        season = games[0]["season"] if games else conn.execute("SELECT MAX(season) FROM games").fetchone()[0]
        snaps = _snapshot_dates(conn, season)
        snap = _snapshot_for_day(snaps, day)
        kp = _kenpom(conn, season, snap) if snap else {}
        polls = _ap_polls(conn, season)
        lines = _load_lines(conn, [g["game_id"] for g in games])
        state, updated = day_state(conn, day), _updated_at(conn)
        # Days with games, so the date picker can skip empty days.
        bounds = conn.execute("SELECT MIN(commence_time_utc), MAX(commence_time_utc) FROM games WHERE season = ?",
                              (season,)).fetchone()
    return {
        "date": day,
        "today": today_central(),
        "state": state,
        "updated_at": updated,
        "kenpom_snapshot": snap,
        "season_first": bounds[0] and _central_date(bounds[0]),
        "season_last": bounds[1] and _central_date(bounds[1]),
        "games": [_summary(g, kp, _ap_at(polls, g["commence_time_utc"]), lines.get(g["game_id"], {}), now_ts)
                  for g in games],
    }


def _team_log(conn, kpid, season, before_ts):
    """The team's final games this season before `before_ts`, oldest first."""
    return [dict(r) for r in conn.execute(
        """SELECT * FROM games
           WHERE season = ? AND (home_kpid = ? OR away_kpid = ?)
             AND commence_time_utc < ? AND is_completed = 1 AND home_score IS NOT NULL
           ORDER BY commence_time_utc""",
        (season, kpid, kpid, before_ts))]


def _log_entry(g, kpid, kp, lines):
    home = g["home_kpid"] == kpid
    me, opp = ("home", "away") if home else ("away", "home")
    pts, opp_pts = g[f"{me}_score"], g[f"{opp}_score"]
    cons = _consensus(lines.get(g["game_id"], {}))
    spread = None if cons["spread"] is None else (cons["spread"] if home else -cons["spread"])
    line_total = cons["total"]
    margin = pts - opp_pts
    total = pts + opp_pts
    cover = None if spread is None else margin + spread
    over = None if line_total is None else total - line_total
    return {
        "game_id": g["game_id"],
        "commence_time": g["commence_time_utc"],
        "game_date": g["game_date_et"],
        "home": home,
        "opponent": _team_name(kp, g[f"{opp}_kpid"], g[f"{opp}_team"]),
        "pts": pts,
        "opp_pts": opp_pts,
        "margin": margin,
        "total": total,
        "spread": spread,            # team's own spread (-12 = 12-point favourite)
        "line_total": line_total,
        "cover_margin": _r(cover),
        "ats": None if cover is None else ("W" if cover > 0 else "L" if cover < 0 else "P"),
        "total_vs_line": _r(over),
        "ou": None if over is None else ("O" if over > 0 else "U" if over < 0 else "P"),
    }


def _records(entries):
    def block(es):
        ats = [e["ats"] for e in es if e["ats"]]
        ou = [e["ou"] for e in es if e["ou"]]
        covers = [e["cover_margin"] for e in es if e["cover_margin"] is not None]
        overs = [e["total_vs_line"] for e in es if e["total_vs_line"] is not None]
        return {
            "games": len(es),
            "wins": sum(e["margin"] > 0 for e in es),
            "losses": sum(e["margin"] < 0 for e in es),
            "ats": {k: ats.count(k) for k in "WLP"},
            "ou": {k: ou.count(k) for k in "OUP"},
            "avg_margin": _r(mean(e["margin"] for e in es), 1) if es else None,
            "avg_cover_margin": _r(mean(covers), 1) if covers else None,
            "avg_pts": _r(mean(e["pts"] for e in es), 1) if es else None,
            "avg_opp_pts": _r(mean(e["opp_pts"] for e in es), 1) if es else None,
            "avg_total": _r(mean(e["total"] for e in es), 1) if es else None,
            "avg_total_vs_line": _r(mean(overs), 1) if overs else None,
        }
    return {"season": block(entries), "last10": block(entries[-N_RECENT:])}


# ---------------------------------------------------------------- league-wide ATS / O-U ranks

_LEAGUE = {}  # season -> (number of finals, rows); closing lines of finished games never change


def _league_results(conn, season):
    """[(tip, home_kpid, away_kpid, home cover margin, total vs line, home margin, total)] for every final this season, oldest
    first, against the same consensus closing line as the team records. Cached until a new final lands."""
    n = conn.execute("SELECT COUNT(*) FROM games WHERE season = ? AND is_completed = 1 AND home_score IS NOT NULL",
                     (season,)).fetchone()[0]
    hit = _LEAGUE.get(season)
    if hit and hit[0] == n:
        return hit[1]
    games = conn.execute(
        """SELECT game_id, commence_time_utc, home_kpid, away_kpid, home_score, away_score FROM games
           WHERE season = ? AND is_completed = 1 AND home_score IS NOT NULL ORDER BY commence_time_utc""",
        (season,)).fetchall()
    lines = _load_lines(conn, [g["game_id"] for g in games])
    rows = []
    for g in games:
        cons = _consensus(lines.get(g["game_id"], {}))
        margin, total = g["home_score"] - g["away_score"], g["home_score"] + g["away_score"]
        rows.append((g["commence_time_utc"], g["home_kpid"], g["away_kpid"],
                     None if cons["spread"] is None else margin + cons["spread"],
                     None if cons["total"] is None else total - cons["total"], margin, total))
    _LEAGUE[season] = (n, rows)
    return rows


def _betting_ranks(conn, season, before_ts):
    """Every team's results, season-to-date and over its own last 10 games, before `before_ts`, ranked across
    the league like the KenPom stats (ties share a rank: 1, 2, 2, 4): win %, cover % and over % (pushes left
    out), average margin, average margin vs the spread, average total and average total vs the line.
    -> ({window: {key: {kpid: (rank, pct)}}}, number of teams ranked)."""
    per = {}
    for tip, home, away, cover, over, margin, total in _league_results(conn, season):
        if tip >= before_ts:
            break
        if home is not None:
            per.setdefault(home, []).append((cover, over, margin, total))
        if away is not None:
            per.setdefault(away, []).append((None if cover is None else -cover, over, -margin, total))

    def avg(xs):
        xs = [x for x in xs if x is not None]
        return mean(xs) if xs else None

    def share(xs):
        """Fraction of the decided games (non-zero) that went the team's way; None if none were decided."""
        xs = [x for x in xs if x]
        return sum(x > 0 for x in xs) / len(xs) if xs else None

    stats = {  # key -> (summary of a team's list of games, i = which field); #1 = highest
        "record": (share, 2), "ats": (share, 0), "margin": (avg, 2), "cover": (avg, 0),
        "ou": (share, 1), "total": (avg, 3), "over": (avg, 1),
    }
    out = {}
    for window, pick in (("season", lambda l: l), ("last10", lambda l: l[-N_RECENT:])):
        out[window] = {key: _rank_pct({k: f(g[i] for g in pick(l)) for k, l in per.items()}, 1)
                       for key, (f, i) in stats.items()}
    return out, len(per)


def get_pregame(game_id):
    now = _utc_now()
    now_ts = now.strftime(TS)
    with _connect() as conn:
        row = conn.execute("SELECT * FROM games WHERE game_id = ?", (game_id,)).fetchone()
        if row is None:
            raise NotFound(game_id)
        g = dict(row)
        season, tip = g["season"], g["commence_time_utc"]
        snaps = _snapshot_dates(conn, season)
        snap = _snapshot_for_day(snaps, _central_date(tip))
        kp = _kenpom(conn, season, snap) if snap else {}
        ranks = _ap_at(_ap_polls(conn, season), tip)

        logs = {s: _team_log(conn, g[f"{s}_kpid"], season, tip) if g[f"{s}_kpid"] is not None else []
                for s in ("away", "home")}
        ids = {game_id} | {x["game_id"] for gs in logs.values() for x in gs}
        lines = _load_lines(conn, ids)

        # KenPom after each recent game: league percentiles of AdjO / AdjD on that snapshot.
        recent = {s: logs[s][-N_RECENT:] for s in logs}
        need = {_snapshot_after_game(snaps, x["game_date_et"]) for gs in recent.values() for x in gs} - {None}
        trend = {}
        for sd in need:
            day = _kenpom(conn, season, sd)
            trend[sd] = (day, _rank_pct({k: t["adjOffEff"] for k, t in day.items()}, 1),
                         _rank_pct({k: t["adjDefEff"] for k, t in day.items()}, -1))
        bet_ranks, n_bet = _betting_ranks(conn, season, tip)

    stats = []
    for col, label, group, direction in KP_STATS:
        rp = _rank_pct({k: t[col] for k, t in kp.items()}, direction or NEUTRAL_RANK_ORDER.get(col, 1))
        cell = lambda kpid: None if kpid not in kp or kp[kpid][col] is None else {
            "value": round(kp[kpid][col], 2), "rank": rp[kpid][0], "pct": rp[kpid][1]}
        stats.append({"key": col, "label": label, "group": group, "direction": direction,
                      "away": cell(g["away_kpid"]), "home": cell(g["home_kpid"])})

    teams = {}
    for s in ("away", "home"):
        kpid = g[f"{s}_kpid"]
        entries = [_log_entry(x, kpid, kp, lines) for x in logs[s]]
        for e in entries[-N_RECENT:]:
            sd = _snapshot_after_game(snaps, e["game_date"])
            if sd and sd in trend and kpid in trend[sd][0]:
                day, o, d = trend[sd]
                e.update({"kp_snapshot": sd, "adjO": _r(day[kpid]["adjOffEff"], 1), "adjO_pct": o[kpid][1],
                          "adjO_rank": o[kpid][0], "adjD": _r(day[kpid]["adjDefEff"], 1),
                          "adjD_pct": d[kpid][1], "adjD_rank": d[kpid][0]})
        records = _records(entries)
        for window, block in records.items():
            for key, field in (("record", "record_rank"), ("ats", "ats_rank"), ("margin", "avg_margin_rank"),
                               ("cover", "avg_cover_margin_rank"), ("ou", "ou_rank"), ("total", "avg_total_rank"),
                               ("over", "avg_total_vs_line_rank")):
                rp = bet_ranks[window][key].get(kpid)
                block[field] = None if rp is None else {"rank": rp[0], "pct": rp[1]}
        teams[s] = {"recent": entries[-N_RECENT:], "records": records}

    books = lines.get(game_id, {})
    end_ts = min(tip, now_ts)
    return {
        "game": _summary(g, kp, ranks, books, now_ts),
        "kenpom": {"snapshot": snap, "data_through": next(iter(kp.values()))["data_through"] if kp else None,
                   "n_teams": len(kp), "stats": stats},
        "teams": teams,
        "n_ranked_teams": n_bet,
        "books": _book_table(books),
        "movement": _movement(books, end_ts),
        "generated_at": now_ts,
    }
