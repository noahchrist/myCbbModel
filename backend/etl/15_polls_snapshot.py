"""AP Top 25 + Coaches Poll -> collect.db (polls).

Source: ESPN's public rankings endpoint (no key, 1 call). The AP itself has no free API; ESPN carries
both polls, with points, first-place votes and "others receiving votes".
Polls come out weekly (Mondays). Safe to run daily: a week's rows are only rewritten when ESPN's
copy of that week differs from what is stored, so re-runs write nothing.

Usage:
    python 15_polls_snapshot.py                     # current week (live)
    python 15_polls_snapshot.py --backfill          # every week of the current season so far
    python 15_polls_snapshot.py --replay FILE.json.gz  # re-ingest a saved payload, no network
"""
import argparse
import sqlite3
import sys
import time

import requests

from logger import get_logger
from common import (
    DB_PATH, RunLog, connect_collect, fmt_ts, load_payload, parse_ts, save_payload, utc_now,
)

logger = get_logger("15_polls_snapshot")

URL = "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/rankings"
POLLS = {"ap": "AP Top 25", "usa": "Coaches Poll"}  # ESPN ranking `type` -> name
MIN_RANKED = 25  # a poll with fewer ranked teams is a bad response (ties can make it 26+)

COLS = ["season", "season_type", "week", "poll", "espn_id", "week_label", "poll_date", "last_updated",
        "kpid", "team", "rank", "previous_rank", "points", "first_place_votes", "record", "loaded_at"]
COMPARE = COLS[:-1]  # loaded_at excluded when deciding whether a week changed


def espn_get(params=None):
    last = None
    for attempt in range(1, 4):
        try:
            r = requests.get(URL, params=params, timeout=30,
                             headers={"User-Agent": "weightroom-polls/1.0"})
            if r.status_code == 200:
                return r.json()
            last = f"HTTP {r.status_code}"
        except (requests.RequestException, ValueError) as e:
            last = str(e)
        logger.warning(f"rankings {params or ''} failed: {last} (attempt {attempt})")
        time.sleep(5 * attempt)
    raise RuntimeError(f"rankings failed after 3 attempts: {last}")


class TeamMatcher:
    """ESPN team -> kpid via master.db teamsMaster (read-only).

    1. "<location> <name>" (e.g. "Illinois Fighting Illini") = The Odds API name we already map.
    2. location = KenPom teamName or one of altNames.
    3. location with "State" -> "St." (KenPom's style: "Michigan St.").
    """

    def __init__(self):
        conn = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
        try:
            rows = conn.execute("SELECT kpid, teamName, altNames, theoddsTeamName FROM teamsMaster").fetchall()
        finally:
            conn.close()
        self.odds, self.names = {}, {}
        for kpid, name, alts, odds in rows:
            if odds:
                self.odds[odds] = kpid
            for n in [name] + (alts.split(",") if alts else []):
                if n:
                    self.names[n.strip().lower()] = kpid

    def kpid(self, team):
        loc, nick = team.get("location") or "", team.get("name") or ""
        if f"{loc} {nick}" in self.odds:
            return self.odds[f"{loc} {nick}"]
        for cand in (loc, loc.replace(" State", " St.")):
            if cand.lower() in self.names:
                return self.names[cand.lower()]
        return None


def _ts(s):
    """ESPN '2026-12-14T08:00Z' -> '2026-12-14T08:00:00Z'."""
    return fmt_ts(parse_ts(s)) if s else None


def build_rows(payload, matcher, loaded_at):
    """One row per ranked or vote-receiving team per poll. Returns {(season, type, week, poll): rows}."""
    weeks, unmatched = {}, set()
    for r in payload.get("rankings", []):
        poll = r.get("type")
        if poll not in POLLS:
            continue
        season = r["season"]["year"]
        season_type = r["season"]["type"]["type"]
        occ = r["occurrence"]
        key = (season, season_type, int(occ["number"]), poll)
        rows = []
        for entry, ranked in [(e, True) for e in r.get("ranks", [])] + [(e, False) for e in r.get("others", [])]:
            t = entry["team"]
            kpid = matcher.kpid(t)
            if kpid is None:
                unmatched.add(f"{t.get('location')} ({t.get('id')})")
            rows.append({
                "season": season, "season_type": season_type, "week": key[2], "poll": poll,
                "espn_id": str(t["id"]), "week_label": occ.get("displayValue"),
                "poll_date": _ts(r.get("date")), "last_updated": _ts(r.get("lastUpdated")),
                "kpid": kpid, "team": t.get("location"),
                "rank": entry.get("current") if ranked else None,
                "previous_rank": entry.get("previous") or None,  # 0 = unranked last week
                "points": entry.get("points"), "first_place_votes": entry.get("firstPlaceVotes"),
                "record": entry.get("recordSummary"), "loaded_at": loaded_at,
            })
        n_ranked = sum(1 for x in rows if x["rank"] is not None)
        if n_ranked < MIN_RANKED:
            raise RuntimeError(f"{POLLS[poll]} {occ.get('displayValue')}: only {n_ranked} ranked teams")
        weeks[key] = rows
    return weeks, sorted(unmatched)


def write_week(conn, key, rows):
    """Replace the week's rows if they differ from what is stored. Returns rows written (0 = unchanged)."""
    where = "season = ? AND season_type = ? AND week = ? AND poll = ?"
    stored = conn.execute(f"SELECT {','.join(COMPARE)} FROM polls WHERE {where} ORDER BY espn_id", key).fetchall()
    fresh = sorted((tuple(r[c] for c in COMPARE) for r in rows), key=lambda x: x[COMPARE.index("espn_id")])
    if stored == fresh:
        return 0
    conn.execute(f"DELETE FROM polls WHERE {where}", key)
    conn.executemany(f"INSERT INTO polls ({','.join(COLS)}) VALUES ({','.join('?' * len(COLS))})",
                     [tuple(r[c] for c in COLS) for r in rows])
    return len(rows)


def main():
    parser = argparse.ArgumentParser()
    g = parser.add_mutually_exclusive_group()
    g.add_argument("--replay", help="ingest a saved payload instead of calling ESPN")
    g.add_argument("--backfill", action="store_true", help="load every week of the current season")
    args = parser.parse_args()

    conn = connect_collect(logger)
    matcher = TeamMatcher()

    with RunLog(conn, "15_polls_snapshot", logger) as run:
        if args.replay:
            payloads = [load_payload(args.replay)]
            logger.info(f"Replaying payload {args.replay}")
        else:
            first = espn_get()
            payloads = [first]
            save_payload("polls", first, utc_now())
            if args.backfill:
                season = first["latestSeason"]["year"]
                latest = int(first["latestWeek"]["number"])
                for week in range(1, latest):
                    time.sleep(1.5)  # also keeps the raw payload file names (1 per second) distinct
                    p = espn_get({"seasons": season, "weeks": week})
                    save_payload("polls", p, utc_now())
                    payloads.append(p)
                logger.info(f"Backfill: fetched weeks 1-{latest} of {season}")

        loaded_at = fmt_ts(utc_now())
        written, changed, unmatched, seen = 0, [], set(), []
        with conn:  # one transaction for the whole run
            for payload in payloads:
                weeks, miss = build_rows(payload, matcher, loaded_at)
                unmatched.update(miss)
                for key, rows in weeks.items():
                    label = f"{key[3]} {key[0]} wk{key[2]}"
                    seen.append(label)
                    n = write_week(conn, key, rows)
                    if n:
                        written += n
                        changed.append(label)
        if not seen:
            raise RuntimeError("no AP / Coaches poll in the response")
        if unmatched:
            logger.warning(f"Poll teams not in teamsMaster (stored with NULL kpid): {sorted(unmatched)}")
        run.rows_written = written
        run.detail = {"weeks": seen, "changed": changed, "unmatched": sorted(unmatched)}
        logger.info(f"Polls: {', '.join(seen)}; " + (f"wrote {written} rows ({', '.join(changed)})"
                                                    if changed else "no changes"))

    conn.close()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        if not getattr(e, "_etl_logged", False):  # failed before RunLog started
            logger.error("15_polls_snapshot failed", exc_info=True)
        sys.exit(1)
