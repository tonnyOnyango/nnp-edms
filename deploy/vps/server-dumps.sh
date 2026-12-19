#!/bin/sh
# Nightly database dumps of Moodle and ADAMS on the VPS, kept for ONE night
# only in /var/backups/nightly: the campus server pulls them (with Moodle's
# files and ADAMS's stored papers) and keeps the history. Lowest priority.
# Run by /etc/cron.d/server-backups at 01:00 Nairobi time.
set -eu
OUT=/var/backups/nightly
mkdir -p $OUT; chmod 700 $OUT
umask 077
run() { nice -n 19 ionice -c3 "$@"; }

# Moodle: consistent dump without locking tables (InnoDB).
run mariadb-dump --single-transaction --quick --routines --events --default-character-set=utf8mb4 moodle \
  | run gzip -6 > $OUT/moodle.sql.gz.tmp
mv $OUT/moodle.sql.gz.tmp $OUT/moodle.sql.gz

# ADAMS: the data (accounts with passwords, documents, assessments,
# settings, stored-file records). Restored onto a fresh ADAMS install (whose
# tables come from the migrations) with deploy/vps/restore-adams-data.sql;
# the same method that moved the data from campus on 19 Dec 2026.
cd /opt/supabase
run docker compose exec -T db pg_dump -U supabase_admin -d postgres --data-only \
  --schema=public --schema=auth --schema=storage \
  --exclude-table=auth.schema_migrations --exclude-table=storage.migrations 2>/dev/null \
  | run gzip -6 > $OUT/adams-data.sql.gz.tmp
mv $OUT/adams-data.sql.gz.tmp $OUT/adams-data.sql.gz
# The table definitions too, for reference if the code were ever lost.
run docker compose exec -T db pg_dump -U supabase_admin -d postgres --schema-only --schema=public 2>/dev/null \
  | run gzip -6 > $OUT/adams-schema.sql.gz.tmp
mv $OUT/adams-schema.sql.gz.tmp $OUT/adams-schema.sql.gz
rm -f $OUT/adams.sql.gz

# Settings needed to rebuild either system (small; contains secrets).
run tar -czf $OUT/server-settings.tar.gz.tmp \
  /srv/nnp-moodle/moodle/config.php \
  /opt/supabase/.env /opt/supabase/.env.functions /opt/supabase/docker-compose.vps.yml \
  /etc/apache2/sites-available /etc/php/8.3/fpm/pool.d /etc/php/8.3/mods-available \
  /etc/mysql/mariadb.conf.d /etc/systemd/system/adams.slice /etc/systemd/system/*.service.d \
  /etc/cron.d /etc/adams /etc/letsencrypt 2>/dev/null || true
mv $OUT/server-settings.tar.gz.tmp $OUT/server-settings.tar.gz

date -u '+%F %T UTC' > $OUT/done
logger -t server-dumps "nightly dumps done: $(du -sh $OUT | cut -f1)"
