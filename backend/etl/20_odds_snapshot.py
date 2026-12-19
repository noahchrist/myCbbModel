"""Odds + scores pulls from The Odds API -> collect.db.

  games           one row per game; identity upserted from the odds feed, final score
                  written once from the scores feed
  odds_lines      one row per (game, book, pull), change-only per book: a pull adds a row for
                  a book only when its line differs from that book's latest row (so the first
                  row ~ opening line seen, the last row before tip-off ~ closing line)

Two jobs share this script (see run_odds.sh / run_daily.sh):
    python 20_odds_snapshot.py --mode odds     # frequent; spreads+totals, 8 books, costs 2 credits
    python 20_odds_snapshot.py --mode scores   # daily; costs 2 credits
    python 20_odds_snapshot.py --mode live-scores   # every 15 min after the odds pull; calls the
                                                    # API (2 credits) only while a game that should be
                                                    # over has no score yet, else exits without a call
    python 20_odds_snapshot.py                 # both
    python 20_odds_snapshot.py --odds-file A --scores-file B    # re-ingest saved payloads, no network
    --key-env THEODDS_API_KEY_FREE             # use the free key (testing)
"""
import argparse
import json
import os
import sys
import time
from datetime import timedelta
from zoneinfo import ZoneInfo

import requests

from logger import get_logger
from common import (
    BOOKS, ODDS_FIELDS, SEASON, RunLog, connect_collect, fmt_ts, latest_book_line,
    load_payload, load_theodds_name_map, parse_ts, save_payload, utc_now, write_book_line,
)

logger = get_logger("20_odds_snapshot")

BASE_URL = "https://api.the-odds-api.com/v4"
SPORT_KEY = "basketball_ncaab"
LOW_CREDIT_WARNING = 1000
MIN_CREDITS_FOR_SCORES = 5
# The odds job stops pulling below this so the daily scores job can keep running.
ODDS_CREDIT_FLOOR = 100
# 2 markets x 1 "region" (up to 10 books). A higher cost means the request changed shape.
EXPECTED_ODDS_COST = 2

EASTERN = ZoneInfo("America/New_York")

# live-scores pulls only while some game tipped between these two ages and has no score:
# a college game takes ~1h50m+, and after 8 h a missing score is a postponement or a
# duplicate listing that the daily run (3 days back) will settle.
LIVE_MIN_AGE = timedelta(minutes=100)
LIVE_MAX_AGE = timedelta(hours=8)


def games_awaiting_scores(conn, now):
    """Games that tipped LIVE_MIN_AGE..LIVE_MAX_AGE ago and still have no score."""
    return conn.execute(
        "SELECT COUNT(*) FROM games WHERE home_score IS NULL "
        "AND commence_time_utc <= ? AND commence_time_utc >= ?",
        (fmt_ts(now - LIVE_MIN_AGE), fmt_ts(now - LIVE_MAX_AGE)),
    ).fetchone()[0]


# ==============================================
# API
# ==============================================

class OddsApi:
    def __init__(self, api_key):
        self.api_key = api_key
        self.requests_made = 0
        self.remaining = None
        self.last_cost = None

    def get(self, endpoint, params):
        params = dict(params, apiKey=self.api_key)
        logger.info(f"Requesting: {endpoint} { {k: v for k, v in params.items() if k != 'apiKey'} }")
        last_error = None
        for attempt in range(1, 4):
            try:
                r = requests.get(f"{BASE_URL}/{endpoint}", params=params, timeout=30)
                if r.status_code < 500:
                    break
                last_error = f"HTTP {r.status_code}"
            except requests.RequestException as e:
                last_error = str(e)
            logger.warning(f"{endpoint} attempt {attempt} failed: {last_error}")
            time.sleep(3 * attempt)
        else:
            raise RuntimeError(f"{endpoint} failed after 3 attempts: {last_error}")

        self.requests_made += 1
        if "x-requests-remaining" in r.headers:
            self.remaining = r.headers["x-requests-remaining"]
            self.last_cost = r.headers.get("x-requests-last")
            logger.info(f"API usage - remaining: {self.remaining}, last cost: {self.last_cost}")
        r.raise_for_status()
        return r.json()


# ==============================================
# Parsing
# ==============================================

def game_date_et(commence_utc):
    """ET calendar date of the game; tip-offs before 4 AM ET belong to the previous day."""
    et = commence_utc.astimezone(EASTERN)
    if et.hour < 4:
        et -= timedelta(days=1)
    return et.date().isoformat()


def extract_book(bookmakers, book_key, home_team, cutoff=None):
    """One bookmaker's h2h/spreads/totals as ({field: value}, book last_update).

    cutoff (the game's tip-off): a market whose own last_update is after it is a live in-game
    quote and is dropped, so only pre-game lines are ever stored. Returns ({}, None) if the
    book doesn't list the game or has no pre-game markets.
    """
    for book in bookmakers:
        if book.get("key") != book_key:
            continue
        out, kept = {}, 0
        for market in book.get("markets", []):
            if cutoff is not None and market.get("last_update") and parse_ts(market["last_update"]) > cutoff:
                continue
            kept += 1
            for o in market.get("outcomes", []):
                if market["key"] == "h2h":
                    side = "home" if o["name"] == home_team else "away"
                    out[f"{side}_hhPrice"] = o["price"]
                elif market["key"] == "spreads":
                    side = "home" if o["name"] == home_team else "away"
                    out[f"{side}_spread"] = o.get("point")
                    out[f"{side}_spreadPrice"] = o["price"]
                elif market["key"] == "totals":
                    side = "over" if o["name"] == "Over" else "under"
                    out[side] = o.get("point")
                    out[f"{side}Price"] = o["price"]
        return out, (book.get("last_update") if kept else None)
    return {}, None


# ==============================================
# Writes
# ==============================================

UPSERT_GAME = """
INSERT INTO games (game_id, season, commence_time_utc, game_date_et, home_team, away_team,
                   home_kpid, away_kpid, first_seen_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(game_id) DO UPDATE SET
    commence_time_utc = excluded.commence_time_utc,
    game_date_et      = excluded.game_date_et,
    home_kpid         = COALESCE(excluded.home_kpid, games.home_kpid),
    away_kpid         = COALESCE(excluded.away_kpid, games.away_kpid)
"""

def upsert_game(conn, game, name_map, now, unmapped):
    """Insert a game, or refresh a stored one's tip time and kpids.

    A stored game keeps the home/away orientation it was first seen with. The Odds API sometimes
    lists a neutral-site game the other way round in one feed than in another (seen: scores feed
    vs odds feed), so kpids, lines and scores must follow the stored home_team / away_team, never
    the current payload's home/away. Returns (commence, home_team, away_team, reversed) where
    reversed = this payload has the teams the other way round from the stored row.
    """
    row = conn.execute("SELECT home_team, away_team FROM games WHERE game_id = ?", (game["id"],)).fetchone()
    home, away = row if row else (game["home_team"], game["away_team"])
    reversed_ = row is not None and (game["home_team"], game["away_team"]) == (row[1], row[0])
    home_kpid, away_kpid = name_map.get(home), name_map.get(away)
    for name, kpid in ((home, home_kpid), (away, away_kpid)):
        if kpid is None:
            unmapped.add(name)
    commence = parse_ts(game["commence_time"])
    conn.execute(UPSERT_GAME, (
        game["id"], SEASON, fmt_ts(commence), game_date_et(commence), home, away,
        home_kpid, away_kpid, fmt_ts(now),
    ))
    return commence, home, away, reversed_


def ingest_odds(conn, odds_data, name_map, now):
    """Returns (rows written, new games, already tipped, unchanged book lines, unmapped, rows per book)."""
    unmapped, rows, started, unchanged, new_games, flipped = set(), 0, 0, 0, 0, 0
    per_book = {b: 0 for b in BOOKS}
    with conn:
        for game in odds_data:
            commence, home, _, reversed_ = upsert_game(conn, game, name_map, now, unmapped)
            flipped += reversed_
            tipped = commence <= now

            # After tip-off the feed carries live lines. Keep a quote only if the book last
            # updated it before the game started (so a pull a few seconds after tip can still
            # capture the true closing line); live quotes are dropped.
            lines = {}
            for book in BOOKS:
                fields, last_update = extract_book(game.get("bookmakers", []), book,
                                                   home, cutoff=commence)
                lines[book] = (tuple(fields.get(f) for f in ODDS_FIELDS), last_update)
            if tipped and not any(v is not None for vals, _ in lines.values() for v in vals):
                started += 1
                continue

            seen_before, game_rows = False, 0
            for book, (values, last_update) in lines.items():
                prev = latest_book_line(conn, game["id"], book)
                seen_before = seen_before or prev is not None
                if tipped and prev is not None:
                    # Post-tip pull: dropped (live) markets must not blank the stored pre-game line.
                    values = tuple(v if v is not None else p for v, p in zip(values, prev))
                if write_book_line(conn, game["id"], book, fmt_ts(now), values, last_update, prev):
                    game_rows += 1
                    per_book[book] += 1
                elif prev is not None:
                    unchanged += 1
            rows += game_rows
            if game_rows and not seen_before:
                new_games += 1
    if flipped:
        logger.info(f"odds: {flipped} game(s) listed home/away reversed vs the stored row; stored orientation kept")
    return rows, new_games, started, unchanged, unmapped, per_book


def ingest_scores(conn, scores_data, name_map, now):
    """Write final scores by team name onto the stored row's home_team / away_team (see upsert_game:
    the scores feed may list a game home/away the other way round from the odds feed)."""
    unmapped, scored, flipped = set(), 0, 0
    with conn:
        for game in scores_data:
            if not game.get("completed"):
                continue
            by_name = {s["name"]: s["score"] for s in game.get("scores") or []}
            if by_name.get(game["home_team"]) is None or by_name.get(game["away_team"]) is None:
                continue
            _, home, away, reversed_ = upsert_game(conn, game, name_map, now, unmapped)
            if by_name.get(home) is None or by_name.get(away) is None:
                logger.warning(f"scores: {game['id']} teams {sorted(by_name)} don't match stored {home} / {away}; skipped")
                continue
            flipped += reversed_
            home_score, away_score = int(by_name[home]), int(by_name[away])
            conn.execute(
                "UPDATE games SET home_score = ?, away_score = ?, pt_diff = ?, pt_total = ?, "
                "is_completed = 1, scored_at = COALESCE(scored_at, ?) WHERE game_id = ?",
                (home_score, away_score, home_score - away_score, home_score + away_score,
                 fmt_ts(now), game["id"]),
            )
            scored += 1
    if flipped:
        logger.info(f"scores: {flipped} game(s) listed home/away reversed vs the stored row; scored by team name")
    return scored, unmapped


# ==============================================
# Main
# ==============================================

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["odds", "scores", "live-scores", "both"], default="both",
                        help="odds = frequent line pull; scores = daily results pull (3 days back); "
                             "live-scores = results pull (1 day back) only while games await a score")
    parser.add_argument("--key-env", default="THEODDS_API_KEY",
                        help="env var holding the API key (THEODDS_API_KEY_FREE for tests)")
    parser.add_argument("--odds-file", help="saved odds payload (skips the odds API call)")
    parser.add_argument("--scores-file", help="saved scores payload (skips the scores API call)")
    parser.add_argument("--now", help="override run time (UTC ISO), for replaying old payloads")
    args = parser.parse_args()

    do_odds = args.mode in ("odds", "both")
    do_scores = args.mode in ("scores", "live-scores", "both")
    live = args.mode == "live-scores"
    script = {"scores": "20_scores_snapshot", "live-scores": "20_live_scores"}.get(args.mode, "20_odds_snapshot")

    conn = connect_collect(logger)
    now = parse_ts(args.now) if args.now else utc_now()
    name_map = load_theodds_name_map()

    if live and not args.scores_file:
        waiting = games_awaiting_scores(conn, now)
        if not waiting:
            conn.close()
            return 0   # nothing should have finished: no API call, no etl_runs row
        # Same floor as the odds job, from the latest run that reported credits.
        last = conn.execute(
            "SELECT detail FROM etl_runs WHERE status = 'ok' AND detail LIKE '%credits_remaining%' "
            "ORDER BY run_id DESC LIMIT 1").fetchone()
        credits = json.loads(last[0]).get("credits_remaining") if last and last[0] else None
        if credits is not None and int(float(credits)) < ODDS_CREDIT_FLOOR:
            logger.warning(f"live-scores: only {credits} credits left; leaving scores to the daily run")
            conn.close()
            return 0
        logger.info(f"live-scores: {waiting} game(s) awaiting a score")

    logger.info(f"Starting {script} for season {SEASON} (mode={args.mode})")

    needs_api = (do_odds and not args.odds_file) or (do_scores and not args.scores_file)
    api = None
    if needs_api:
        api_key = os.environ.get(args.key_env)
        if not api_key:
            raise ValueError(f"Missing {args.key_env} in environment variables or .env file")
        api = OddsApi(api_key)

    with RunLog(conn, script, logger) as run:
        detail = {}
        unmapped = set()
        written = 0

        # ---- odds ----
        if do_odds:
            last = conn.execute(
                "SELECT detail FROM etl_runs WHERE script = ? AND status = 'ok' "
                "ORDER BY run_id DESC LIMIT 1", (script,)).fetchone()
            last_credits = json.loads(last[0]).get("credits_remaining") if last and last[0] else None
            if api and last_credits is not None and int(float(last_credits)) < ODDS_CREDIT_FLOOR:
                raise RuntimeError(f"Only {last_credits} credits left; odds job paused to protect scores")

            if args.odds_file:
                odds_data = load_payload(args.odds_file)
            else:
                # `bookmakers` (not `regions`): up to 10 books bill as one region.
                odds_data = api.get(f"sports/{SPORT_KEY}/odds", {
                    "markets": "spreads,totals",
                    "bookmakers": ",".join(BOOKS),
                    "oddsFormat": "american",
                })
                logger.info(f"Saved raw odds payload: {save_payload('odds', odds_data, now)}")
                detail["credits_cost"] = api.last_cost
                if api.last_cost is not None and int(float(api.last_cost)) > EXPECTED_ODDS_COST:
                    logger.warning(f"Odds pull cost {api.last_cost} credits (expected {EXPECTED_ODDS_COST})")

            rows, new_games, started, unchanged, unm, per_book = ingest_odds(conn, odds_data, name_map, now)
            unmapped |= unm
            books_in_feed = sorted({b["key"] for g in odds_data for b in g.get("bookmakers", [])})
            logger.info(f"Odds: {len(odds_data)} games in feed, {rows} rows written "
                        f"({new_games} new games, {unchanged} unchanged book lines), "
                        f"{started} already tipped (skipped); books in feed: {books_in_feed}")
            written += rows
            detail.update(games_in_feed=len(odds_data), rows=rows, rows_per_book=per_book,
                          new_games=new_games, unchanged=unchanged, already_tipped=started,
                          books_in_feed=books_in_feed)

        # ---- scores ----
        if do_scores:
            if args.scores_file:
                scores_data = load_payload(args.scores_file)
            elif api.remaining is not None and int(float(api.remaining)) < MIN_CREDITS_FOR_SCORES:
                raise RuntimeError(f"Only {api.remaining} API credits left; skipping scores")
            else:
                scores_data = api.get(f"sports/{SPORT_KEY}/scores", {"daysFrom": 1 if live else 3})
                logger.info(f"Saved raw scores payload: {save_payload('scores', scores_data, now)}")

            scored, unm = ingest_scores(conn, scores_data, name_map, now)
            unmapped |= unm
            logger.info(f"Scores: {scored} completed games written")
            written += scored
            detail["scored"] = scored

        if unmapped:
            logger.warning(f"{len(unmapped)} team names not in teamsMaster (kpid NULL): {sorted(unmapped)}")
        if api and api.remaining is not None and int(float(api.remaining)) < LOW_CREDIT_WARNING:
            logger.warning(f"Low API credits: {api.remaining} remaining")

        run.rows_written = written
        detail.update(unmapped_teams=sorted(unmapped), credits_remaining=api.remaining if api else None)
        run.detail = detail

    conn.close()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        if not getattr(e, "_etl_logged", False):  # failed before RunLog started
            logger.error("20_odds_snapshot failed", exc_info=True)
        sys.exit(1)
