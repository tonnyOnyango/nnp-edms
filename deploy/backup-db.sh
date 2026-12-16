#!/usr/bin/env bash
# Nightly logical backup of the self-hosted database (schema + data, including
# auth users). Copy the backup folder off this server too (rclone, restic, or a
# Google Drive sync), or a disk failure takes the backups with it.
#   Usage: deploy/backup-db.sh /opt/supabase /var/backups/nnp-edms [days-to-keep]
set -euo pipefail
SB_DIR="${1:?supabase docker dir}"; OUT="${2:?backup dir}"; KEEP="${3:-14}"
mkdir -p "$OUT"
stamp="$(date +%Y%m%d-%H%M)"
cd "$SB_DIR"
docker compose exec -T db pg_dumpall -U postgres --clean --if-exists | gzip > "$OUT/edms-$stamp.sql.gz"
find "$OUT" -name 'edms-*.sql.gz' -mtime +"$KEEP" -delete
echo "Saved $OUT/edms-$stamp.sql.gz"
