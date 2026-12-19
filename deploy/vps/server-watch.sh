#!/bin/sh
# Server watch for the VPS that runs Moodle and ADAMS. Every 5 minutes it
# checks memory, disk, load, both sites, the services and the backups, and
# emails the administrator when something goes wrong and when it is fixed.
# Every morning it sends a short summary.
#
#   server-watch            run the checks (cron, every 5 minutes)
#   server-watch summary    send the morning summary (cron, 06:00 Nairobi)
#   server-watch status     show the current state, send nothing
#   server-watch test       send a test email
#
# Recipients: /etc/adams/alert-to (one address per line). Name shown in the
# emails: /etc/adams/server-name. Mail goes out
# through the ADAMS mailbox (SMTP settings in /opt/supabase/.env).
set -u
STATE=/var/lib/server-watch
mkdir -p $STATE
NOW=$STATE/now; PREV=$STATE/prev; HIST=$STATE/history.log
# Name used in the emails: /etc/adams/server-name (falls back to the hostname).
HOST=$(cat /etc/adams/server-name 2>/dev/null || hostname)
: > $NOW

# problem KEY "message": a problem found on this run
problem() { echo "$1|$2" >> $NOW; }
# confirmed KEY "message": only after two runs in a row (avoids blips)
confirmed() {
  if grep -q "^$1|" $STATE/pending 2>/dev/null; then problem "$1" "$2"; fi
  echo "$1|$2" >> $STATE/pending.new
}
: > $STATE/pending.new

pct_mem=$(awk '/MemTotal/{t=$2} /MemAvailable/{a=$2} END{printf "%d", (t-a)*100/t}' /proc/meminfo)
swap_mb=$(awk '/SwapTotal/{t=$2} /SwapFree/{f=$2} END{printf "%d", (t-f)/1024}' /proc/meminfo)
disk=$(df --output=pcent / | tail -1 | tr -dc 0-9)
load5=$(awk '{print $2}' /proc/loadavg)
adams_mb=$(( $(cat /sys/fs/cgroup/adams.slice/memory.current 2>/dev/null || echo 0) / 1048576 ))

check() {
  [ "$pct_mem" -ge 93 ] && problem mem "Memory almost full: ${pct_mem}% in use"
  [ "$pct_mem" -ge 85 ] && [ "$pct_mem" -lt 93 ] && confirmed mem "Memory high: ${pct_mem}% in use"
  [ "$swap_mb" -ge 512 ] && confirmed swap "Server is using ${swap_mb} MB of swap (memory is short; things slow down)"
  [ "$disk" -ge 85 ] && problem disk "Disk almost full: ${disk}% used"
  [ "$disk" -ge 70 ] && [ "$disk" -lt 85 ] && problem disk "Disk ${disk}% used (warning level 70%)"
  awk -v l="$load5" 'BEGIN{exit !(l >= 3.0)}' && confirmed load "Server busy: load ${load5} on 2 cores"
  [ "$adams_mb" -ge 1850 ] && confirmed adamsmem "ADAMS is near its memory cap: ${adams_mb} MB of 2048 MB"

  # Sites (time in seconds; a slow answer counts as a problem)
  r=$(curl -s -o /dev/null -m 20 -w "%{http_code} %{time_total}" https://lms.nyamirapoly.ac.ke/login/index.php)
  set -- $r
  [ "$1" = 200 ] || confirmed moodle "Moodle is not answering (HTTP $1)"
  [ "$1" = 200 ] && awk -v t="$2" 'BEGIN{exit !(t > 5)}' && confirmed moodleslow "Moodle is slow: login page took ${2} s"
  r=$(curl -s -o /dev/null -m 20 -w "%{http_code}" https://adams.nyamirapoly.cloud/)
  [ "$r" = 200 ] || confirmed adams "ADAMS portal is not answering (HTTP $r)"
  anon=$(grep ^ANON_KEY= /opt/supabase/.env | cut -d= -f2- | tr -d "'\"")
  r=$(curl -s -o /dev/null -m 20 -w "%{http_code}" -H "apikey: $anon" https://adams-api.nyamirapoly.cloud/auth/v1/health)
  [ "$r" = 200 ] || confirmed adamsapi "ADAMS data service is not answering (HTTP $r)"

  for s in apache2 php8.3-fpm mariadb docker; do
    systemctl is-active -q $s || problem "svc-$s" "Service $s is not running"
  done
  bad=$(cd /opt/supabase && docker compose ps -a --format '{{.Service}} {{.State}} {{.Health}}' 2>/dev/null | awk '$2!="running" || ($3!="" && $3!="healthy") {print $1}' | xargs)
  [ -n "$bad" ] && confirmed containers "ADAMS parts not healthy: $bad"

  # Moodle's PHP workers all busy (visitors queued)
  mcr=$(curl -s -m 5 http://127.0.0.1:8081/fpm-status | awk -F: '/max children reached/{gsub(/ /,"",$2); print $2}')
  old=$(cat $STATE/fpm-mcr 2>/dev/null || echo 0); echo "${mcr:-0}" > $STATE/fpm-mcr
  [ -n "$mcr" ] && [ "$mcr" -gt "$old" ] && problem fpm "All 32 Moodle PHP workers were busy (visitors had to wait): consider more workers or more memory"

  # Out-of-memory kills since the last run
  oom=$(journalctl -k --since "-6min" --no-pager -q 2>/dev/null | grep -c "Out of memory\|oom-kill")
  [ "$oom" -gt 0 ] && problem oom "The server ran out of memory and stopped a process ($oom event(s)); see journalctl -k"

  # Certificates
  for h in lms.nyamirapoly.ac.ke adams.nyamirapoly.cloud; do
    end=$(echo | timeout 10 openssl s_client -connect $h:443 -servername $h 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
    [ -n "$end" ] || continue
    days=$(( ( $(date -d "$end" +%s) - $(date +%s) ) / 86400 ))
    [ "$days" -lt 14 ] && problem "cert-$h" "Certificate for $h expires in $days days (renewal is failing)"
  done

  # Backups: tonight's dumps, and the campus server's pull
  if [ -f /var/backups/nightly/done ]; then
    age=$(( ( $(date +%s) - $(stat -c %Y /var/backups/nightly/done) ) / 3600 ))
    [ "$age" -gt 26 ] && problem dumps "Nightly database dumps are ${age} hours old"
  fi
  fp=$(ssh-keygen -lf /etc/adams/backup-pull.pub 2>/dev/null | awk '{print $2}')
  if [ -n "$fp" ] && ! journalctl -u ssh --since "-30h" --no-pager -q 2>/dev/null | grep -q "$fp"; then
    problem pull "The campus server has not collected the backups for over 30 hours (is it switched on and online?)"
  fi
}

mail_admin() { # subject, body on stdin
  [ -s /etc/adams/alert-to ] || { logger -t server-watch "no /etc/adams/alert-to: $1"; return 0; }
  python3 - "$1" <<'PY'
import os, smtplib, ssl, sys
from email.message import EmailMessage
env = {}
for line in open("/opt/supabase/.env"):
    if "=" in line and not line.startswith("#"):
        k, v = line.rstrip("\n").split("=", 1)
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"": v = v[1:-1]
        env[k] = v
to = [a.strip() for a in open("/etc/adams/alert-to") if a.strip() and not a.startswith("#")]
msg = EmailMessage()
msg["Subject"] = sys.argv[1]
from email.utils import formataddr
name = open('/etc/adams/server-name').read().strip() if os.path.exists('/etc/adams/server-name') else 'Server'
msg["From"] = formataddr((f"{name} monitor", env.get('SMTP_ADMIN_EMAIL', '')))
msg["To"] = ", ".join(to)
msg.set_content(sys.stdin.read())
host, port = env["SMTP_HOST"], int(env.get("SMTP_PORT") or 587)
if port == 465:
    s = smtplib.SMTP_SSL(host, port, context=ssl.create_default_context(), timeout=30)
else:
    s = smtplib.SMTP(host, port, timeout=30); s.starttls(context=ssl.create_default_context())
s.login(env["SMTP_USER"], env["SMTP_PASS"]); s.send_message(msg); s.quit()
PY
}

numbers() {
  echo "Memory in use: ${pct_mem}% (ADAMS ${adams_mb} MB of its 2048 MB cap), swap ${swap_mb} MB"
  echo "Disk: ${disk}% used ($(df -h --output=avail / | tail -1 | tr -d ' ') free)"
  echo "Load (5 min): ${load5} on 2 cores"
  echo "ADAMS mode: $( [ -e /etc/adams/exam-mode ] && echo EXAM || echo normal )"
}

case "${1:-check}" in
  check)
    check
    mv $STATE/pending.new $STATE/pending
    sort -u -o $NOW $NOW; touch $PREV
    new=$(cut -d'|' -f1 $NOW | grep -vxF -f "$(cut -d'|' -f1 $PREV | sed '/^$/d' > $STATE/k; echo $STATE/k)" || true)
    gone=$(cut -d'|' -f1 $PREV | grep -vxF -f "$(cut -d'|' -f1 $NOW | sed '/^$/d' > $STATE/k2; echo $STATE/k2)" || true)
    if [ -n "$new" ]; then
      { echo "Problem(s) on $HOST at $(TZ=Africa/Nairobi date '+%F %H:%M') Nairobi time:"; echo
        for k in $new; do grep "^$k|" $NOW | cut -d'|' -f2- | sed 's/^/  - /'; done
        echo; numbers; echo; echo "You will get another email when it is resolved."
      } > $STATE/mail
      mail_admin "ALERT $HOST: $(grep "^$(echo $new | cut -d' ' -f1)|" $NOW | cut -d'|' -f2- | cut -c1-70)" < $STATE/mail
      for k in $new; do echo "$(date '+%F %T') PROBLEM $(grep "^$k|" $NOW | cut -d'|' -f2-)" >> $HIST; done
    fi
    if [ -n "$gone" ]; then
      { echo "Resolved on $HOST at $(TZ=Africa/Nairobi date '+%F %H:%M') Nairobi time:"; echo
        for k in $gone; do grep "^$k|" $PREV | cut -d'|' -f2- | sed 's/^/  - /'; done
        echo; numbers; } > $STATE/mail
      mail_admin "Resolved on $HOST" < $STATE/mail
      for k in $gone; do echo "$(date '+%F %T') RESOLVED $(grep "^$k|" $PREV | cut -d'|' -f2-)" >> $HIST; done
    fi
    cp $NOW $PREV ;;
  status)
    check; rm -f $STATE/pending.new; numbers; echo; echo "Problems now:"; cut -d'|' -f2- $NOW | sed 's/^/  - /'; [ -s $NOW ] || echo "  none" ;;
  summary)
    rm -f $STATE/pending.new
    MEM=/var/log/adams/memory.log
    peak=$(tail -n 288 $MEM 2>/dev/null | sort -k3 -n | tail -1)
    { echo "Morning summary for $HOST ($(TZ=Africa/Nairobi date '+%A %F'))"; echo
      echo "Now:"; check; numbers | sed 's/^/  /'; echo
      [ -n "$peak" ] && echo "Busiest moment in the last 24 h: $(echo "$peak" | awk '{print $3"% memory at "$2" UTC (ADAMS "$4" MB, swap "$5" MB)"}')"
      echo "Moodle PHP workers 'all busy' count since last restart: $(cat $STATE/fpm-mcr 2>/dev/null || echo 0)"
      echo "Backups: dumps $(cat /var/backups/nightly/done 2>/dev/null || echo missing); campus pull: $(journalctl -u ssh --since -30h --no-pager -q 2>/dev/null | grep -c "$(ssh-keygen -lf /etc/adams/backup-pull.pub 2>/dev/null | awk '{print $2}')") session(s) in the last 30 h"
      echo; echo "Problems and fixes in the last 24 h:"
      awk -v d="$(date -d '-24 hours' '+%F %T')" '$0 >= d' $HIST 2>/dev/null | sed 's/^/  /'
      awk -v d="$(date -d '-24 hours' '+%F %T')" '$0 >= d' $HIST 2>/dev/null | grep -q . || echo "  none"
      echo; echo "Guide: deploy/VPS-GUIDE.md (section 5) in the ADAMS code."
    } > $STATE/summary
    mail_admin "Daily server summary: $HOST" < $STATE/summary ;;
  test)
    { echo "Test email from the server monitor on $HOST."; echo; check; numbers; } | mail_admin "Test: server monitor for $HOST" && echo sent ;;
esac
