"""Morning job: today's picks for every active model, then refresh this season's training rows.

  venv/bin/python -m app.engine.daily [--day YYYY-MM-DD]   (from backend/; last step of run_daily.sh)

Picks are priced at the consensus line at run time (after the 12:05 UTC KenPom snapshot) and
locked: a model runs at most once per day (model_runs).
"""
import argparse
import sys

from . import training
from .common import SEASON, collect, master, today_central, utc_now
from .grade import grade
from .picks import load_models, run_day
from .store import ensure_schema


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--day", default=None, help="Central day (default today)")
    args = ap.parse_args()
    ensure_schema()
    day = args.day or today_central()
    mconn, cconn = master(), collect()
    try:
        models = load_models(mconn)
        res = run_day(mconn, cconn, day, models, "live", cutoff=utc_now())
        print(f"{utc_now()} daily {day}: {len(res)} model(s) ran, {sum(res.values())} picks "
              f"({len(models) - len(res)} had already run)")
        n = training.write(mconn, training.build_kp2027(cconn, SEASON), f"kp{SEASON}")
        print(f"{utc_now()} train_games kp{SEASON}: {n} rows")
        n_close, n_final = grade(mconn, cconn)
        print(f"{utc_now()} grade: {n_close} closing lines, {n_final} results")
    except Exception as e:  # noqa: BLE001
        print(f"{utc_now()} daily failed: {e!r}", file=sys.stderr)
        sys.exit(1)
    finally:
        mconn.close(); cconn.close()


if __name__ == "__main__":
    main()
