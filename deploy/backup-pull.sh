#!/bin/sh
# Pull the VPS's nightly backups (Moodle + ADAMS) to the campus server and
# keep dated copies. Runs on campus at 02:00 (crontab of the server user);
# the VPS never sends anything: its key only lets campus READ the folder
# /srv/backup-export (nightly dumps, Moodle's files, ADAMS's stored papers).
#
#   deploy/backup-pull.sh            pull now
#   deploy/backup-pull.sh --status   what is kept and how big
#
# Copies: every day for 14 days, Sundays for 8 weeks, the 1st of each month
# for 12 months. Unchanged files are stored once (hard links), so many
# copies cost little more than one.
set -eu
DEST="${BACKUP_DEST:-$HOME/server-backups/vps}"
KEY="${BACKUP_KEY:-$HOME/.ssh/server_backup_pull}"
VPS="${VPS:-root@191.215.44.237}"
LOG="$DEST/pull.log"
mkdir -p "$DEST/snapshots"; chmod 700 "$DEST"

if [ "${1:-}" = "--status" ]; then
  ls -1 "$DEST/snapshots"; du -sh "$DEST"; tail -n 5 "$LOG" 2>/dev/null; exit 0
fi

TODAY=$(date +%F)
NEW="$DEST/snapshots/$TODAY"
LAST=$(ls -1d "$DEST"/snapshots/20* 2>/dev/null | grep -v "/$TODAY$" | tail -1 || true)
TMP="$DEST/snapshots/.incoming-$TODAY"
SSH="ssh -i $KEY -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes -o ConnectTimeout=30"

log() { echo "$(date '+%F %T') $*" >> "$LOG"; }
fail() { log "FAILED: $*"; echo "Backup pull failed: $*" >&2; exit 1; }

# Wait until tonight's dumps are done (written by the VPS at 01:00).
mkdir -p "$TMP"
rsync -e "$SSH" "$VPS:nightly/done" "$TMP/.done" 2>/dev/null || fail "cannot reach the VPS or no dumps yet"
done_at=$(cat "$TMP/.done"); rm -f "$TMP/.done"

LINK=""; [ -n "$LAST" ] && LINK="--link-dest=$LAST"
for part in nightly moodledata adams-storage; do
  mkdir -p "$TMP/$part"
  # shellcheck disable=SC2086
  rsync -a --delete --no-owner --no-group --chmod=Du=rwx,Dgo=,Fu=rw,Fgo= \
    --exclude=cache/ --exclude=localcache/ --exclude=sessions/ --exclude=temp/ \
    ${LINK:+$LINK/$part} -e "$SSH" "$VPS:$part/" "$TMP/$part/" \
    || fail "rsync of $part"
done
# Sanity: the dumps must be complete gzip files.
for f in moodle adams-data adams-schema; do gzip -t "$TMP/nightly/$f.sql.gz" || fail "$f.sql.gz is damaged"; done

rm -rf "$NEW"; mv "$TMP" "$NEW"
log "OK $TODAY (dumps from $done_at): $(du -sh "$NEW" | cut -f1) new copy, $(du -sh "$DEST" | cut -f1) in total"

# Keep: 14 daily, 8 Sundays, 12 firsts of the month.
cd "$DEST/snapshots"
for d in 20*; do
  age=$(( ( $(date +%s) - $(date -d "$d" +%s) ) / 86400 ))
  dow=$(date -d "$d" +%u); dom=$(date -d "$d" +%d)
  if [ $age -le 14 ] || { [ "$dow" = 7 ] && [ $age -le 56 ]; } || { [ "$dom" = 01 ] && [ $age -le 366 ]; }; then continue; fi
  rm -rf "$d"; log "removed old copy $d"
done
