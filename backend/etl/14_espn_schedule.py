"""ESPN schedule -> collect.db (espn_schedule) and an early games.site.

Why: KenPom fanmatch (12_kenpom_fanmatch.py) is the best source of where a game is played, but its
API only serves dates up to today, and most books open lines the day before. ESPN's public
scoreboard (no key) lists games days ahead with a neutral-site flag and the real home team, so
this step fills games.site for upcoming games while it is still NULL. On game day fanmatch
overwrites it (and adds Semi-Home, which ESPN doesn't have: ESPN calls those games neutral).
Checked 2026-12-22 on 2,150 games: ESPN agreed with fanmatch on home vs neutral for 99.7%.

    site = 'neutral' if ESPN says neutralSite, else 'home' if ESPN's home team is games.home_team,
           else 'away' (the odds feed listed the teams the other way round).
    games.site_source = 'espn' (fanmatch sets 'kenpom').

Games match on both teams (kpid via teamsMaster as for polls, else name similarity) and tip times
within 12 hours. Only rows with site NULL are written.

Usage:
    python 14_espn_schedule.py                  # fetch today (US Eastern) + the next 2 days, then match
    python 14_espn_schedule.py --date 2026-12-23 --days 1
    python 14_espn_schedule.py --match-only     # no network: match stored rows to games added since
    python 14_espn_schedule.py --replay FILE.json.gz   # re-ingest a saved payload, no network
    (--now ISO matches around another time, for tests and replays)
"""
import argparse
import difflib
import importlib.util
import os
import re
import sys
import time
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import requests

from logger import get_logger
from common import RunLog, connect_collect, fmt_ts, load_payload, parse_ts, save_payload, utc_now

logger = get_logger("14_espn_schedule")

_spec = importlib.util.spec_from_file_location(
    "polls_snapshot", os.path.join(os.path.dirname(os.path.abspath(__file__)), "15_polls_snapshot.py"))
_polls = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_polls)
TeamMatcher = _polls.TeamMatcher

URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard"
DAYS_AHEAD = 2          # today + this many days
MATCH_WINDOW_H = 12     # ESPN start vs games.commence_time_utc
MIN_FIT = 1.4           # sum of the two teams' fit (see match_games); one team plays once per window
ET = ZoneInfo("America/New_York")

COLS = ["espn_id", "game_date", "start_utc", "home", "away", "home_kpid", "away_kpid", "neutral",
        "venue", "city", "state", "status", "loaded_at"]


def espn_get(d):
    params = {"dates": d.strftime("%Y%m%d"), "groups": 50, "limit": 400}   # groups 50 = Division I
    last = None
    for attempt in range(1, 4):
        try:
            r = requests.get(URL, params=params, timeout=30, headers={"User-Agent": "weightroom-schedule/1.0"})
            if r.status_code == 200:
                return r.json()
            last = f"HTTP {r.status_code}"
        except (requests.RequestException, ValueError) as e:
            last = str(e)
        logger.warning(f"scoreboard {d} failed: {last} (attempt {attempt})")
        time.sleep(5 * attempt)
    raise RuntimeError(f"scoreboard {d} failed after 3 attempts: {last}")


def build_rows(day, payload, matcher, loaded_at):
    """One row per ESPN event on the date. Returns (rows, unmatched team names)."""
    rows, unmatched = [], set()
    for e in payload.get("events", []):
        c = e["competitions"][0]
        t = {x["homeAway"]: x["team"] for x in c.get("competitors", [])}
        if "home" not in t or "away" not in t:
            continue
        kp = {}
        for side in ("home", "away"):
            kp[side] = matcher.kpid(t[side])
            if kp[side] is None:
                unmatched.add(t[side].get("displayName") or t[side].get("location"))
        venue = c.get("venue") or {}
        addr = venue.get("address") or {}
        start = c.get("date") or e.get("date")
        rows.append({
            "espn_id": str(e["id"]), "game_date": day,
            "start_utc": fmt_ts(parse_ts(start)) if start else None,
            "home": t["home"].get("displayName"), "away": t["away"].get("displayName"),
            "home_kpid": kp["home"], "away_kpid": kp["away"],
            "neutral": 1 if c.get("neutralSite") else 0,
            "venue": venue.get("fullName"), "city": addr.get("city"), "state": addr.get("state"),
            "status": ((e.get("status") or {}).get("type") or {}).get("name"),
            "loaded_at": loaded_at,
        })
    return rows, unmatched


def write_date(conn, day, rows):
    """Replace one date's rows. An event ESPN moved to another date moves with it."""
    conn.execute("DELETE FROM espn_schedule WHERE game_date = ?", (day,))
    ids = [r["espn_id"] for r in rows]
    if ids:
        conn.execute(f"DELETE FROM espn_schedule WHERE espn_id IN ({','.join('?' * len(ids))})", ids)
    conn.executemany(f"INSERT INTO espn_schedule ({','.join(COLS)}) VALUES ({','.join('?' * len(COLS))})",
                     [tuple(r[c] for c in COLS) for r in rows])
    return len(rows)


def _norm(s):
    s = (s or "").lower().replace("state", "st").replace("saint", "st")
    return re.sub(r"[^a-z ]", "", s)


def _team_score(kpid, name, e_kpid, e_name):
    """1.0 if the kpids agree, else name similarity (ESPN and The Odds API spell some schools
    differently: "App State" / "Appalachian St", "UAlbany" / "Albany")."""
    if kpid is not None and kpid == e_kpid:
        return 1.0
    return difflib.SequenceMatcher(None, _norm(name), _norm(e_name)).ratio()


def match_games(conn, now=None):
    """Set games.site for upcoming / recent games whose site is still NULL. Returns (matched, candidates).
    A game matches the ESPN event within MATCH_WINDOW_H of its tip whose two teams fit best (both
    orientations); the fit must be >= MIN_FIT (2.0 = both kpids agree)."""
    now = now or utc_now()
    lo, hi = fmt_ts(now - timedelta(days=1)), fmt_ts(now + timedelta(days=DAYS_AHEAD + 2))
    games = conn.execute("""SELECT game_id, commence_time_utc, home_team, away_team, home_kpid, away_kpid
                            FROM games WHERE site IS NULL AND commence_time_utc BETWEEN ? AND ?""",
                         (lo, hi)).fetchall()
    if not games:
        return 0, 0
    s_lo, s_hi = fmt_ts(now - timedelta(days=2)), fmt_ts(now + timedelta(days=DAYS_AHEAD + 3))
    sched = [(parse_ts(r[0]),) + tuple(r[1:]) for r in conn.execute(
        """SELECT start_utc, home, away, home_kpid, away_kpid, neutral FROM espn_schedule
           WHERE start_utc BETWEEN ? AND ?""", (s_lo, s_hi))]
    matched = 0
    with conn:
        for game_id, tip, home, away, hk, ak in games:
            t = parse_ts(tip)
            best, best_fit = None, 0.0
            for start, e_home, e_away, e_hk, e_ak, neutral in sched:
                if abs((start - t).total_seconds()) > MATCH_WINDOW_H * 3600:
                    continue
                same = _team_score(hk, home, e_hk, e_home) + _team_score(ak, away, e_ak, e_away)
                flip = _team_score(hk, home, e_ak, e_away) + _team_score(ak, away, e_hk, e_home)
                if max(same, flip) > best_fit:
                    best, best_fit = (neutral, same >= flip), max(same, flip)
            if best is None or best_fit < MIN_FIT:
                continue
            neutral, same = best
            site = "neutral" if neutral else ("home" if same else "away")
            conn.execute("UPDATE games SET site = ?, site_source = 'espn' WHERE game_id = ? AND site IS NULL",
                         (site, game_id))
            matched += 1
    return matched, len(games)


def main():
    parser = argparse.ArgumentParser()
    g = parser.add_mutually_exclusive_group()
    g.add_argument("--replay", help="ingest a saved payload instead of calling ESPN")
    g.add_argument("--match-only", action="store_true", help="no network: match stored rows to games")
    parser.add_argument("--date", help="first date, YYYY-MM-DD (default: today, US Eastern)")
    parser.add_argument("--days", type=int, default=DAYS_AHEAD + 1, help="number of dates to fetch")
    parser.add_argument("--now", help="ISO UTC time to match around (testing / replays); default now")
    args = parser.parse_args()

    conn = connect_collect(logger)
    now = parse_ts(args.now) if args.now else None
    if args.match_only:
        # every 15 min from run_odds.sh: no etl_runs row or log line unless it set something
        matched, cand = match_games(conn, now)
        if matched:
            logger.info(f"ESPN schedule (match only): site set for {matched} of {cand} upcoming games with no location")
        conn.close()
        return 0
    with RunLog(conn, "14_espn_schedule", logger) as run:
        written, dates, unmatched = 0, [], set()
        if args.replay:
            payloads = load_payload(args.replay)
            logger.info(f"Replaying payload {args.replay}")
        else:
            start = date.fromisoformat(args.date) if args.date else datetime.now(ET).date()
            payloads = {}
            for i in range(args.days):
                d = start + timedelta(days=i)
                payloads[d.isoformat()] = espn_get(d)
                time.sleep(0.5)
            save_payload("espn_schedule", payloads, utc_now())
        matcher = TeamMatcher()
        loaded_at = fmt_ts(utc_now())
        with conn:
            for day, payload in payloads.items():
                rows, miss = build_rows(day, payload, matcher, loaded_at)
                unmatched.update(miss)
                written += write_date(conn, day, rows)
                dates.append(f"{day}:{len(rows)}")
        matched, cand = match_games(conn, now)
        run.rows_written = written + matched
        run.detail = {"dates": dates, "schedule_rows": written, "site_set": matched, "site_null_candidates": cand,
                      "unmatched_teams": len(unmatched)}
        if unmatched:
            # mostly non-D1 opponents (those games have no kpid in `games` either)
            logger.info(f"ESPN teams without a kpid: {len(unmatched)}")
        logger.info(f"ESPN schedule: {', '.join(dates)}; site set for {matched} of {cand} "
                    f"upcoming games with no location")
    conn.close()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        if not getattr(e, "_etl_logged", False):  # failed before RunLog started
            logger.error("14_espn_schedule failed", exc_info=True)
        sys.exit(1)
