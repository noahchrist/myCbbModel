"""KenPom fanmatch -> collect.db: where each game is played (home / semi-home / neutral).

Neither The Odds API nor KenPom's stat endpoints say whether a game is at a neutral site, and The
Odds API's home team is arbitrary at neutral sites. KenPom's fanmatch endpoint lists every D1 game
on a date with a Location ('Home', 'Semi-Home', 'Neutral') for its home team, plus KenPom's own
pre-game prediction. One call per date (+1 `teams` call per run to map names to kpid).

Writes kenpom_fanmatch (a re-pull of a date replaces that date's rows) and kenpom_fanmatch_pulls,
then sets games.site / games.kp_game_id for matching games (same ET date +/-1, same two kpids).
games.site is from the perspective of games.home_team:
    home | semi_home | neutral | semi_away | away
'away'/'semi_away' mean KenPom has the teams the other way round from The Odds API.

Usage:
    python 12_kenpom_fanmatch.py                              # today's games (US Eastern date)
    python 12_kenpom_fanmatch.py --date 2026-12-05
    python 12_kenpom_fanmatch.py --from 2025-11-03 --to 2026-04-06   # backfill; skips dates already pulled
    python 12_kenpom_fanmatch.py --replay FILE.json.gz [FILE ...]    # re-ingest saved payloads, no network
    python 12_kenpom_fanmatch.py --rematch                    # re-apply stored rows to games, no network
"""
import argparse
import importlib.util
import os
import sys
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import requests

from logger import get_logger
from common import RunLog, connect_collect, fmt_ts, load_payload, save_payload, utc_now

logger = get_logger("12_kenpom_fanmatch")

# reuse the snapshot script's request helper (429 / Retry-After handling); its name starts with a digit
_spec = importlib.util.spec_from_file_location(
    "kenpom_snapshot", os.path.join(os.path.dirname(os.path.abspath(__file__)), "10_kenpom_snapshot.py"))
snap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(snap)

DELAY_BETWEEN_CALLS = snap.DELAY_BETWEEN_CALLS
SITE = {  # (KenPom location, KenPom home is our home?) -> games.site
    ("Home", True): "home", ("Home", False): "away",
    ("Semi-Home", True): "semi_home", ("Semi-Home", False): "semi_away",
    ("Neutral", True): "neutral", ("Neutral", False): "neutral",
}
REMATCH_DAYS = 7  # every run re-applies the last week's stored rows to games added since


def season_of(d):
    """KenPom season (`y`) for a date: the year the season ends."""
    return d.year + 1 if d.month >= 7 else d.year


def session():
    api_key = os.environ.get("KENPOM_API_KEY")
    if not api_key:
        raise ValueError("Missing KENPOM_API_KEY in environment variables or .env file")
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {api_key}", "User-Agent": "weightroom-kenpom-fanmatch/1.0"})
    return s


def pull(s, d, teams_by_season):
    """One date's payload: the fanmatch rows plus the name -> kpid map used to read them."""
    y = season_of(d)
    if y not in teams_by_season:
        teams = snap.kenpom_get(s, "teams", {"y": y})
        teams = teams if isinstance(teams, list) else teams.get("teams", [])
        teams_by_season[y] = {t["TeamName"]: t["TeamID"] for t in teams}
        time.sleep(DELAY_BETWEEN_CALLS)
    # fanmatch answers 404 (not an empty list) for a date with no games, e.g. Christmas Eve
    r = s.get(f"{snap.BASE_URL}/api.php", params={"endpoint": "fanmatch", "d": d.isoformat()}, timeout=60)
    if r.status_code == 404:
        games = []
    elif r.status_code == 200:
        games = r.json()
    else:   # 429 / transient errors: the shared helper's retry + Retry-After handling
        time.sleep(DELAY_BETWEEN_CALLS)
        games = snap.kenpom_get(s, "fanmatch", {"d": d.isoformat()})
    return {"date": d.isoformat(), "season": y, "team_ids": teams_by_season[y], "games": games or []}


def write_date(conn, payload, loaded_at):
    """Replace one date's fanmatch rows. Returns (rows written, names with no kpid)."""
    ids = payload["team_ids"]
    rows, unknown = [], set()
    for g in payload["games"]:
        hk, vk = ids.get(g.get("Home")), ids.get(g.get("Visitor"))
        unknown |= {n for n, k in ((g.get("Home"), hk), (g.get("Visitor"), vk)) if k is None}
        rows.append((payload["season"], payload["date"], g["GameID"], loaded_at,
                     g.get("Home"), g.get("Visitor"), hk, vk, g.get("Location"),
                     g.get("HomeRank"), g.get("VisitorRank"), g.get("HomePred"), g.get("VisitorPred"),
                     g.get("HomeWP"), g.get("PredTempo"), g.get("ThrillScore")))
    with conn:
        conn.execute("DELETE FROM kenpom_fanmatch WHERE game_date = ?", (payload["date"],))
        conn.executemany(f"INSERT OR REPLACE INTO kenpom_fanmatch VALUES ({','.join('?' * 16)})", rows)
        conn.execute("INSERT OR REPLACE INTO kenpom_fanmatch_pulls VALUES (?, ?, ?)",
                     (payload["date"], loaded_at, len(rows)))
    return len(rows), sorted(unknown)


def match_games(conn, start, end):
    """Set games.site / kp_game_id for games dated start..end (ET) from stored fanmatch rows.
    Returns (matched, games in range)."""
    fm = conn.execute("""SELECT game_date, kp_game_id, home_kpid, visitor_kpid, location
                         FROM kenpom_fanmatch
                         WHERE game_date BETWEEN date(?, '-1 day') AND date(?, '+1 day')
                           AND home_kpid IS NOT NULL AND visitor_kpid IS NOT NULL""",
                      (start, end)).fetchall()
    by_pair = {}
    for gd, gid, hk, vk, loc in fm:
        by_pair.setdefault(frozenset((hk, vk)), []).append((gd, gid, hk, loc))
    games = conn.execute("""SELECT game_id, game_date_et, home_kpid, away_kpid FROM games
                            WHERE game_date_et BETWEEN ? AND ?
                              AND home_kpid IS NOT NULL AND away_kpid IS NOT NULL""",
                         (start, end)).fetchall()
    matched = 0
    with conn:
        for game_id, gd, hk, ak in games:
            cands = by_pair.get(frozenset((hk, ak)), [])
            # same date first, else a neighbouring day (ET vs KenPom's date at the edges)
            cands = sorted(cands, key=lambda c: abs((date.fromisoformat(c[0]) - date.fromisoformat(gd)).days))
            if not cands or abs((date.fromisoformat(cands[0][0]) - date.fromisoformat(gd)).days) > 1:
                continue
            _, kp_gid, kp_home, loc = cands[0]
            site = SITE.get((loc, kp_home == hk))
            if site is None:
                logger.warning(f"Unknown fanmatch location {loc!r} for game {game_id}")
                continue
            conn.execute("UPDATE games SET site = ?, kp_game_id = ?, site_source = 'kenpom' WHERE game_id = ?",
                         (site, kp_gid, game_id))
            matched += 1
    return matched, len(games)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", help="one date, YYYY-MM-DD (default: today, US Eastern)")
    parser.add_argument("--from", dest="start", help="backfill start date")
    parser.add_argument("--to", dest="end", help="backfill end date (inclusive)")
    parser.add_argument("--force", action="store_true", help="backfill: re-pull dates already pulled")
    parser.add_argument("--replay", nargs="+", help="ingest saved payloads instead of calling KenPom")
    parser.add_argument("--rematch", action="store_true", help="only re-apply stored rows to games")
    args = parser.parse_args()

    conn = connect_collect(logger)
    with RunLog(conn, "12_kenpom_fanmatch", logger) as run:
        today = datetime.now(ZoneInfo("America/New_York")).date()
        dates_done = []
        if args.replay:
            for path in args.replay:
                payload = load_payload(path)
                n, unknown = write_date(conn, payload, fmt_ts(utc_now()))
                dates_done.append(payload["date"])
                run.rows_written += n
                logger.info(f"Replayed {path}: {payload['date']} {n} games"
                            + (f"; no kpid for {unknown}" if unknown else ""))
        elif not args.rematch:
            if args.start:
                d0, d1 = date.fromisoformat(args.start), date.fromisoformat(args.end or args.start)
                todo = [d0 + timedelta(days=i) for i in range((d1 - d0).days + 1)]
                if not args.force:
                    done = {r[0] for r in conn.execute("SELECT game_date FROM kenpom_fanmatch_pulls")}
                    todo = [d for d in todo if d.isoformat() not in done]
            else:
                todo = [date.fromisoformat(args.date) if args.date else today]
            logger.info(f"Pulling fanmatch for {len(todo)} date(s)")
            s, teams_by_season = session(), {}
            for i, d in enumerate(todo):
                if i:
                    time.sleep(DELAY_BETWEEN_CALLS)
                now = utc_now()
                payload = pull(s, d, teams_by_season)
                save_payload("fanmatch", payload, now)
                n, unknown = write_date(conn, payload, fmt_ts(now))
                dates_done.append(d.isoformat())
                run.rows_written += n
                logger.info(f"{d}: {n} games" + (f"; no kpid for {unknown}" if unknown else ""))

        # apply to games: the dates just written plus the last week (games the odds feed added later)
        lo = min(dates_done + [(today - timedelta(days=REMATCH_DAYS)).isoformat()])
        hi = max(dates_done + [today.isoformat()])
        if args.rematch:
            lo = "2000-01-01"
        matched, total = match_games(conn, lo, hi)
        unmatched = conn.execute("""SELECT game_date_et, away_team, home_team FROM games
                                    WHERE game_date_et BETWEEN ? AND ? AND site IS NULL
                                      AND home_kpid IS NOT NULL AND away_kpid IS NOT NULL
                                      AND game_date_et IN (SELECT game_date FROM kenpom_fanmatch_pulls)
                                    ORDER BY game_date_et LIMIT 20""", (lo, hi)).fetchall()
        logger.info(f"games {lo}..{hi}: {matched}/{total} matched to fanmatch "
                    f"({len(unmatched)}{'+' if len(unmatched) == 20 else ''} unmatched on pulled dates)")
        for u in unmatched[:10]:
            logger.warning(f"no fanmatch row for {u[0]} {u[1]} @ {u[2]}")
        run.detail = {"dates": len(dates_done), "games_matched": matched, "games_in_range": total,
                      "unmatched_sample": [list(u) for u in unmatched]}
    conn.close()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        if not getattr(e, "_etl_logged", False):
            logger.error("12_kenpom_fanmatch failed", exc_info=True)
        sys.exit(1)
