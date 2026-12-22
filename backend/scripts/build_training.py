"""Build / refresh master.db `train_games` (see app/engine/training.py).

  venv/bin/python scripts/build_training.py            # everything
  venv/bin/python scripts/build_training.py --static   # history + last season (once; ~450 ESPN calls first time;
                                                       # hist_pit needs data/raw/kenpom_archive/)
  venv/bin/python scripts/build_training.py --current  # this season to date (the daily job runs this)

Run from backend/. Prints row counts and data checks.
"""
import argparse
import os
import sqlite3
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.engine import common, training  # noqa: E402


def report(df, name):
    print(f"\n== {name}: {len(df)} games, {df.date.min()} .. {df.date.max()}")
    print(f"   site: {df.site_label.value_counts(dropna=False).to_dict()}")
    print(f"   score check: {df.score_check.value_counts(dropna=False).to_dict()}")
    for site, g in df.groupby("site"):
        print(f"   site={site}: n={len(g)}  mean margin {g.pt_diff.mean():+.2f}  "
              f"home win {np.mean(g.pt_diff > 0):.3f}  mean total {g.pt_total.mean():.1f}")
    z = df[training.H + training.A].astype(float)
    print(f"   features: mean {np.nanmean(z.values):+.3f}  sd {np.nanstd(z.values):.3f}  "
          f"nulls {int(z.isna().sum().sum())}")
    if df.line_spread.notna().any():
        print(f"   with morning spread {df.line_spread.notna().sum()}, total {df.line_total.notna().sum()}, "
              f"close spread {df.close_spread.notna().sum()}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--static", action="store_true")
    ap.add_argument("--current", action="store_true")
    args = ap.parse_args()
    both = not (args.static or args.current)
    m = sqlite3.connect(common.DB_PATH, timeout=30)
    c = common.collect()
    if args.static or both:
        hist = training.build_hist(m)
        for name, df in (("hist", hist), ("hist_pit", training.build_hist_pit(hist)),
                         ("kp2026", training.build_kp2026(m, c))):
            n = training.write(m, df, name)
            report(df, name)
            print(f"   wrote {n}")
    if args.current or both:
        df = training.build_kp2027(c, common.SEASON)
        n = training.write(m, df, f"kp{common.SEASON}")
        report(df, f"kp{common.SEASON}")
        print(f"   wrote {n}")


if __name__ == "__main__":
    main()
