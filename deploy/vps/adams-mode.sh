#!/bin/sh
# Exam mode for Moodle exam windows: ADAMS stays usable but gets less of the
# server, and its jobs that can wait are skipped.
#
#   adams-mode exam     ADAMS limited to 1 GB memory and a tenth of Moodle's CPU share
#   adams-mode normal   back to the usual limits (2 GB, a quarter)
#   adams-mode status   current mode, limits and use
#
# The setting survives a reboot.
set -eu
FLAG=/etc/adams/exam-mode
mkdir -p /etc/adams
case "${1:-status}" in
  exam)
    systemctl set-property adams.slice MemoryHigh=768M MemoryMax=1G CPUWeight=10 IOWeight=10
    date '+%F %H:%M' > $FLAG
    logger -t adams-mode "exam mode ON"; echo "Exam mode ON: Moodle first, ADAMS limited." ;;
  normal)
    systemctl set-property adams.slice MemoryHigh=1536M MemoryMax=2G CPUWeight=25 IOWeight=25
    rm -f $FLAG
    logger -t adams-mode "exam mode OFF"; echo "Normal mode." ;;
  status) ;;
  *) sed -n 2,9p "$0"; exit 1 ;;
esac
if [ -e $FLAG ]; then echo "Mode: EXAM (since $(cat $FLAG))"; else echo "Mode: normal"; fi
systemctl show adams.slice -p MemoryHigh -p MemoryMax -p CPUWeight -p MemoryCurrent | sed 's/=/: /'
