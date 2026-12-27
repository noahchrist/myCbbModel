#!/usr/bin/env bash
# Frequent odds pull (spreads + totals, 2 credits), then a scores pull (2 credits) only if some
# game should have finished but has no score yet, then gives games the odds feed just added a location from
# the stored ESPN schedule (no network), then grades model picks (closing lines, CLV, results; app.engine.grade,
# no network). Run from cron every 15 min (see COLLECTION.md).
# Own lock, separate from run_daily.sh, so it never blocks or is blocked by the daily job;
# SQLite WAL + busy_timeout handle the concurrent writes. If a pull is still running the
# next one is skipped silently (exit 0) - a missed 15-minute slot is harmless.

cd "$(dirname "$0")" || exit 1
PY="../venv/bin/python"

exec 8>/tmp/weightroom_odds.lock
flock -n 8 || exit 0

rc=0
"$PY" 20_odds_snapshot.py --mode odds || rc=1
"$PY" 20_odds_snapshot.py --mode live-scores || rc=1
"$PY" 14_espn_schedule.py --match-only || rc=1
(cd .. && venv/bin/python -m app.engine.grade) || rc=1
exit $rc
