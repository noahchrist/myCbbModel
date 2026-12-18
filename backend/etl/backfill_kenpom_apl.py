"""One-off backfill: average possession length (aplOff / aplDef) for existing KenPom snapshots.

KenPom's `ratings` response always carried APL_Off / APL_Def, but the snapshot ETL didn't store them
until 2026-12-18. Every snapshot's full response is saved under data/raw/kenpom/, named by the
same timestamp as its rows' `loaded_at`, so each snapshot is matched to exactly the payload it was
built from. Only aplOff / aplDef are written (kenpom_raw values, kenpom_norm z-scores computed the
same way as the daily run); no other column is touched. Safe to re-run.

Usage (from backend/etl, with the repo venv):
    python backfill_kenpom_apl.py --dry-run   # report what would change, write nothing
    python backfill_kenpom_apl.py
"""
import argparse
import importlib.util
import os
import sys

from logger import get_logger
from common import SEASON, RAW_DIR, RunLog, connect_collect, load_payload, parse_ts

logger = get_logger("backfill_kenpom_apl")

FIELDS = ("aplOff", "aplDef")

# reuse the daily script's join and z-scoring (its file name starts with a digit, so no plain import)
_spec = importlib.util.spec_from_file_location(
    "kenpom_snapshot", os.path.join(os.path.dirname(os.path.abspath(__file__)), "10_kenpom_snapshot.py"))
snap = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(snap)


def payload_path(loaded_at):
    """Raw payload saved by the run whose rows carry this loaded_at (same `now`)."""
    when = parse_ts(loaded_at)
    return os.path.join(RAW_DIR, "kenpom", when.strftime("%Y-%m"), f"kenpom_{when.strftime('%Y%m%dT%H%M%SZ')}.json.gz")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="report only; write nothing")
    args = parser.parse_args()

    conn = connect_collect(logger)  # adds the aplOff / aplDef columns if this DB predates them
    snapshots = conn.execute(
        "SELECT snapshot_date, loaded_at, COUNT(*) FROM kenpom_raw WHERE season = ? "
        "GROUP BY snapshot_date, loaded_at ORDER BY snapshot_date", (SEASON,)).fetchall()
    logger.info(f"{len(snapshots)} snapshots for season {SEASON}{' (dry run)' if args.dry_run else ''}")

    with RunLog(conn, "backfill_kenpom_apl", logger) as run:
        updates_raw, updates_norm, missing, report = [], [], [], []
        for snapshot_date, loaded_at, n_rows in snapshots:
            path = payload_path(loaded_at)
            if not os.path.exists(path):
                missing.append(snapshot_date)
                logger.warning(f"{snapshot_date}: no raw payload at {path}; skipped")
                continue
            rows, _ = snap.build_rows(load_payload(path))
            norm = {r["kpid"]: r for r in snap.normalize(rows)}
            have = {k for (k,) in conn.execute(
                "SELECT kpid FROM kenpom_raw WHERE season = ? AND snapshot_date = ?", (SEASON, snapshot_date))}
            matched = [r for r in rows if r["kpid"] in have]
            for r in matched:
                key = (SEASON, snapshot_date, r["kpid"])
                updates_raw.append((r["aplOff"], r["aplDef"], *key))
                updates_norm.append((norm[r["kpid"]]["aplOff"], norm[r["kpid"]]["aplDef"], *key))
            through = rows[0]["data_through"] if rows else None
            report.append((snapshot_date, len(matched), n_rows, through))
            logger.info(f"{snapshot_date}: {len(matched)}/{n_rows} teams matched (DataThrough {through!r})")

        run.detail = {"snapshots": len(snapshots), "missing_payloads": missing, "dry_run": args.dry_run}
        if not args.dry_run:
            with conn:
                conn.executemany(
                    "UPDATE kenpom_raw SET aplOff = ?, aplDef = ? WHERE season = ? AND snapshot_date = ? AND kpid = ?",
                    updates_raw)
                conn.executemany(
                    "UPDATE kenpom_norm SET aplOff = ?, aplDef = ? WHERE season = ? AND snapshot_date = ? AND kpid = ?",
                    updates_norm)
            run.rows_written = len(updates_raw) + len(updates_norm)
        short = [d for d, m, n, _ in report if m != n]
        logger.info(f"{'Would update' if args.dry_run else 'Updated'} {len(updates_raw)} raw + {len(updates_norm)} norm rows; "
                    f"{len(missing)} snapshots without a payload; {len(short)} with unmatched teams {short[:10]}")
    conn.close()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:
        if not getattr(e, "_etl_logged", False):
            logger.error("backfill_kenpom_apl failed", exc_info=True)
        sys.exit(1)
