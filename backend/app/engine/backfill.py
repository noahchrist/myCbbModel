"""Picks for past days, as the model would have made them that morning (13:00 UTC line, that
day's KenPom snapshot), then graded. Used for demo models and a new model's history.

  venv/bin/python -m app.engine.backfill [--since 2026-11-15] [--model ID ...]   (from backend/)
"""
import argparse
from datetime import date, timedelta

from .common import BACKFILL_START, collect, master, today_central, utc_now
from .grade import grade
from .picks import load_models, run_day
from .store import ensure_schema


def backfill(mconn, cconn, models, since=BACKFILL_START, until=None, live_today=True):
    """Backfill [since, until] (default through yesterday), then today live for untipped games."""
    today = today_central()
    until = until or (date.fromisoformat(today) - timedelta(days=1)).isoformat()
    d, total = date.fromisoformat(since), 0
    while d.isoformat() <= until:
        total += sum(run_day(mconn, cconn, d.isoformat(), models, "backfill").values())
        d += timedelta(days=1)
    if live_today:
        total += sum(run_day(mconn, cconn, today, models, "live", cutoff=utc_now()).values())
    grade(mconn, cconn)
    return total


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default=BACKFILL_START)
    ap.add_argument("--model", type=int, nargs="*")
    args = ap.parse_args()
    ensure_schema()
    mconn, cconn = master(), collect()
    models = load_models(mconn, args.model)
    n = backfill(mconn, cconn, models, args.since)
    print(f"backfill: {len(models)} model(s), {n} picks")


if __name__ == "__main__":
    main()
