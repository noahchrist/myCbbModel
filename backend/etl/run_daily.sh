#!/usr/bin/env bash
# Daily collection: KenPom snapshot, KenPom fanmatch (game locations), ESPN schedule (locations for the next days), AP/Coaches polls (weekly, idempotent daily), then scores (odds are pulled by run_odds.sh), then
# the model engine's daily picks (app.engine.daily: picks at the morning line, train_games refresh, grading). Run from cron (see COLLECTION.md).
# Takes a lock so runs can never overlap; a failure in one step does not skip the others,
# but the exit code is non-zero if any failed.

cd "$(dirname "$0")" || exit 1
PY="../venv/bin/python"

exec 9>/tmp/weightroom_etl.lock
if ! flock -n 9; then
    echo "$(date -u +%FT%TZ) another ETL run holds the lock; exiting" >&2
    exit 1
fi

rc=0
"$PY" 10_kenpom_snapshot.py || rc=1
"$PY" 12_kenpom_fanmatch.py || rc=1
"$PY" 14_espn_schedule.py || rc=1
"$PY" 15_polls_snapshot.py || rc=1
"$PY" 20_odds_snapshot.py --mode scores || rc=1
(cd .. && venv/bin/python -m app.engine.daily) || rc=1
exit $rc
