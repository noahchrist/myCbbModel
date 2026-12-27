#!/usr/bin/env bash
# Nightly backup of what can't be rebuilt: master.db, collect.db and the raw API responses (data/raw).
# Run from the server's cron (see AGENTS.md, "Backups"). It needs no arguments.
#
#   data/backups/{master,collect}-dayNN.db.gz   consistent, checked copies, one per day of the month, so
#                                               they overwrite themselves after a month (no clean-up needed)
#   the other server                            the same files + data/raw, over a key that can only write into
#                                               its backup folder and can't delete there; skipped if
#                                               BACKUP_REMOTE isn't set
#
# Not included: .env (secrets; keep your own copy).
# Restore: gunzip -c master-dayNN.db.gz > master.db (stop the API first, and remove master.db-wal / -shm).
set -uo pipefail
umask 077

REPO="${WEIGHTROOM_DIR:-$HOME/myCbbModel}"
OUT="$REPO/data/backups"
REMOTE="${BACKUP_REMOTE:-}"
KEY="${BACKUP_KEY:-$HOME/.ssh/weightroom_backup}"
KNOWN="${BACKUP_KNOWN_HOSTS:-$HOME/.ssh/weightroom_backup_known_hosts}"
day=$(date -u +%d)
rc=0
log() { echo "$(date -u +%FT%TZ) backup: $*"; }

exec 7>"/tmp/weightroom_backup.lock"
if command -v flock >/dev/null && ! flock -n 7; then log "another backup is running; exiting"; exit 1; fi
mkdir -p "$OUT"
trap 'rm -f "$OUT"/.tmp-*' EXIT

for db in master collect; do
    tmp="$OUT/.tmp-$db.db"
    rm -f "$tmp"*
    if sqlite3 -cmd ".timeout 60000" "$REPO/data/$db.db" ".backup '$tmp'" \
        && [ "$(sqlite3 "$tmp" 'PRAGMA quick_check')" = "ok" ] \
        && [ "$(sqlite3 "$tmp" 'SELECT count(*) FROM sqlite_master')" -gt 0 ] \
        && gzip "$tmp" && gzip -t "$tmp.gz"; then
        mv "$tmp.gz" "$OUT/$db-day$day.db.gz"     # replaces last month's copy only once the new one is good
        log "$db.db ok ($(du -h "$OUT/$db-day$day.db.gz" | cut -f1))"
    else
        log "$db.db FAILED; earlier copies kept"
        rc=1
    fi
done

if [ -n "$REMOTE" ]; then
    ssh_cmd="ssh -i $KEY -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=20 -o UserKnownHostsFile=$KNOWN"
    if rsync -rt --chmod=D700,F600 --exclude='.tmp-*' -e "$ssh_cmd" "$OUT/" "$REMOTE:db/" \
        && rsync -rt --chmod=D700,F600 -e "$ssh_cmd" "$REPO/data/raw/" "$REMOTE:raw/"; then
        log "copied to the other server"
    else
        log "copy to the other server FAILED"
        rc=1
    fi
fi
exit $rc
