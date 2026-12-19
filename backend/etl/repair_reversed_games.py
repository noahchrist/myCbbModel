"""One-off repair: games whose kpids and scores were stored reversed relative to their team names.

Before 2026-12-19 the scores ingest took the scores feed's home/away at face value. When that feed
listed a neutral-site game the other way round from the odds feed, the row got the scores feed's
kpids and scores while home_team / away_team (and every odds_lines row) kept the odds feed's.
Example: Duke-UConn 2026-11-25 stored as Duke 63, UConn 77 (Duke won 77-63).

A row is reversed when home_kpid is the teamsMaster kpid of away_team and away_kpid that of
home_team. The fix swaps kpids and scores back to the team-name orientation (names and lines are
right) and clears games.site / kp_game_id so `12_kenpom_fanmatch.py --rematch` recomputes them.
Back up collect.db first. Safe to re-run (a repaired row no longer matches).

Usage (from backend/etl, with the repo venv):
    python repair_reversed_games.py --dry-run   # list what would change, write nothing
    python repair_reversed_games.py
    python 12_kenpom_fanmatch.py --rematch
"""
import argparse
import sys

from logger import get_logger
from common import RunLog, connect_collect, load_theodds_name_map

logger = get_logger("repair_reversed_games")


def find_reversed(conn, name_map):
    rows = conn.execute("""SELECT game_id, game_date_et, home_team, away_team, home_kpid, away_kpid,
                                  home_score, away_score FROM games""").fetchall()
    out = []
    for r in rows:
        gid, d, home, away, hk, ak, hs, as_ = r
        nh, na = name_map.get(home), name_map.get(away)
        if nh is None or na is None or nh == na:
            continue
        if hk == na and ak == nh:
            out.append(r)
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="report only; write nothing")
    args = parser.parse_args()

    conn = connect_collect(logger)
    name_map = load_theodds_name_map()
    bad = find_reversed(conn, name_map)
    scored = sum(1 for r in bad if r[6] is not None)
    logger.info(f"{len(bad)} game(s) with kpids reversed vs team names ({scored} with scores)")
    for gid, d, home, away, hk, ak, hs, as_ in bad[:15]:
        now_txt = f"{away} {as_} @ {home} {hs}" if hs is not None else f"{away} @ {home} (no score)"
        fix_txt = f"{away} {hs} @ {home} {as_}" if hs is not None else "kpids only"
        logger.info(f"  {d}  stored: {now_txt}  ->  {fix_txt}")
    if args.dry_run or not bad:
        conn.close()
        return 0

    with RunLog(conn, "repair_reversed_games", logger) as run:
        with conn:
            for gid, d, home, away, hk, ak, hs, as_ in bad:
                conn.execute(
                    """UPDATE games SET home_kpid = ?, away_kpid = ?, home_score = ?, away_score = ?,
                           pt_diff = ?, pt_total = ?, site = NULL, kp_game_id = NULL
                       WHERE game_id = ?""",
                    (ak, hk, as_, hs, (as_ - hs) if hs is not None else None,
                     (as_ + hs) if hs is not None else None, gid))
        run.rows_written = len(bad)
        run.detail = {"repaired": len(bad), "with_scores": scored}
    logger.info(f"Repaired {len(bad)} game(s). Next: python 12_kenpom_fanmatch.py --rematch")
    conn.close()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        if not getattr(e, "_etl_logged", False):
            logger.error("repair_reversed_games failed", exc_info=True)
        sys.exit(1)
