#!/bin/sh
# ADAMS scheduled jobs on the VPS, run by /etc/cron.d/adams. Keys are read
# from Supabase's settings when a job runs, so the cron file holds none.
#
#   adams-jobs mail | reminders | digest | offload | backup | memsample | memreport
#
# In exam mode (adams-mode exam) the jobs that can wait (reminders, Drive
# offload) are skipped; mail and backups always run.
# While /etc/adams/testing exists (this server is a test copy next to another
# live ADAMS), reminders, the morning summary and Drive offload are skipped,
# so staff do not get emails twice and files are not uploaded twice.
set -eu
SB=/opt/supabase
APP=/opt/nnp-edms
BACKUPS=/var/backups/adams
KEEP_DAYS=14
API=http://127.0.0.1:8000/functions/v1
FLAG=/etc/adams/exam-mode
TESTING=/etc/adams/testing
MEMLOG=/var/log/adams/memory.log

env_get() { grep -E "^$2=" "$1" | tail -1 | cut -d= -f2-; }
deferrable() { [ -e "$FLAG" ] && { logger -t adams-jobs "exam mode: skipped $1"; exit 0; } || true; }
shared() { [ -e "$TESTING" ] && { logger -t adams-jobs "test copy: skipped $1"; exit 0; } || true; }
call() { # function, auth style (the router checks a JWT, so cron calls carry the public key)
  anon=$(env_get $SB/.env ANON_KEY); cron=$(env_get $SB/.env.functions CRON_SECRET)
  if [ "$2" = service ]; then
    svc=$(env_get $SB/.env SERVICE_ROLE_KEY)
    curl -fsS -m 300 -X POST "$API/$1" -H "apikey: $svc" -H "Authorization: Bearer $svc" -H "Content-Type: application/json" -d '{}'
  else
    curl -fsS -m 300 -X POST "$API/$1" -H "apikey: $anon" -H "Authorization: Bearer $anon" -H "x-cron-secret: $cron" -H "Content-Type: application/json" -d '{}'
  fi >/dev/null
}

case "${1:-}" in
  mail)      call assessment-mail cron ;;
  reminders) shared reminders; deferrable reminders; call send-verifier-reminders cron ;;
  digest)    shared digest; call send-daily-digest cron ;;
  offload)   shared offload; deferrable offload; call run-offload-schedules service ;;
  backup)
    mkdir -p $BACKUPS; chmod 700 $BACKUPS
    stamp=$(date +%Y%m%d-%H%M)
    nice -n 15 ionice -c3 $APP/deploy/backup-db.sh $SB $BACKUPS $KEEP_DAYS >/dev/null
    # Stored papers and signatures (the storage service's files).
    nice -n 15 ionice -c3 tar -czf $BACKUPS/adams-files-$stamp.tar.gz -C $SB/volumes storage
    find $BACKUPS -name 'adams-files-*.tar.gz' -mtime +$KEEP_DAYS -delete
    logger -t adams-jobs "backup done: $BACKUPS ($(du -sh $BACKUPS | cut -f1))" ;;
  memsample)
    mkdir -p "$(dirname $MEMLOG)"
    # time, % of memory in use (all programs), MB used by ADAMS, swap MB used
    used=$(awk '/MemTotal/{t=$2} /MemAvailable/{a=$2} END{printf "%d", (t-a)*100/t}' /proc/meminfo)
    adams=$(( $(cat /sys/fs/cgroup/adams.slice/memory.current 2>/dev/null || echo 0) / 1048576 ))
    swap=$(awk '/SwapTotal/{t=$2} /SwapFree/{f=$2} END{printf "%d", (t-f)/1024}' /proc/meminfo)
    echo "$(date +%F\ %H:%M) $used $adams $swap" >> $MEMLOG ;;
  memreport)
    # Peak of the last 24 hours (288 samples); warn above 75 %.
    peak=$(tail -n 288 $MEMLOG 2>/dev/null | sort -k3 -n | tail -1)
    [ -n "$peak" ] || exit 0
    pct=$(echo "$peak" | awk '{print $3}')
    msg="memory peak in the last 24 h: ${pct}% at $(echo "$peak" | awk '{print $1" "$2}') (ADAMS $(echo "$peak" | awk '{print $4}') MB, swap $(echo "$peak" | awk '{print $5}') MB)"
    if [ "$pct" -ge 75 ]; then
      logger -p user.warning -t adams-jobs "WARNING $msg: time to consider KVM 4"
      echo "$(date +%F) WARNING $msg" >> /var/log/adams/warnings.log
    else
      logger -t adams-jobs "$msg"
    fi
    tail -n 9000 $MEMLOG > $MEMLOG.tmp && mv $MEMLOG.tmp $MEMLOG ;;
  *) sed -n 2,9p "$0"; exit 1 ;;
esac
