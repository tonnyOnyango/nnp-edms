#!/bin/sh
# Put the committed code live on BOTH ADAMS copies: the online VPS (live
# data) and the campus server (test copy). Run from /opt/nnp-edms on the
# campus server, after committing and pushing:
#
#   deploy/release.sh            both
#   deploy/release.sh --vps      online only
#   deploy/release.sh --campus   campus only
#
# Online: backs up the database, copies the code, applies new migrations,
# updates the functions when they changed, publishes the portal.
# Campus: publishes the portal; database and function changes need sudo, so
# the commands are printed for you to run.
set -eu
cd "$(dirname "$0")/.."
WHAT="${1:-both}"
VPS="${VPS:-root@191.215.44.237}"
VPS_KEY="${VPS_KEY:-$HOME/.ssh/adams_vps}"
SSH="ssh -i $VPS_KEY -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes"
say() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }

# Only committed, pushed code goes out.
if [ -n "$(git status --porcelain --untracked-files=no -- . ':!package-lock.json')" ]; then
  echo "Uncommitted changes: commit them first." >&2; exit 1
fi
git fetch -q origin campus
[ "$(git rev-parse HEAD)" = "$(git rev-parse origin/campus)" ] || { echo "Push first (git push)." >&2; exit 1; }
HEAD=$(git rev-parse --short HEAD)

say "Checks"
npx tsc --noEmit -p tsconfig.app.json
tail -n +4 supabase/functions/_shared/validation.ts | cmp -s - src/lib/validation.ts || \
  { echo "src/lib/validation.ts differs from supabase/functions/_shared/validation.ts" >&2; exit 1; }

if [ "$WHAT" != "--campus" ]; then
  OLD=$($SSH "$VPS" 'cat /opt/nnp-edms/.adams-version 2>/dev/null' || true)
  say "Online ($VPS): $OLD -> $HEAD"
  if [ -n "$OLD" ] && git cat-file -e "$OLD" 2>/dev/null; then
    CHANGED=$(git diff --name-only "$OLD" HEAD -- supabase/migrations supabase/functions deploy/docker-compose.nnp.yml deploy/seed-storage.sql)
  else
    CHANGED=all
  fi
  $SSH "$VPS" 'adams-jobs backup && echo "database backed up"'
  git archive --format=tar HEAD | $SSH "$VPS" 'tar -x -C /opt/nnp-edms'
  if echo "$CHANGED" | grep -q "supabase/migrations\|seed-storage\|^all$"; then
    $SSH "$VPS" 'cd /opt/nnp-edms && bash deploy/apply-migrations.sh /opt/supabase'
  else echo "No database changes."; fi
  if echo "$CHANGED" | grep -q "supabase/functions\|docker-compose.nnp\|^all$"; then
    $SSH "$VPS" 'cd /opt/nnp-edms && bash deploy/sync-functions.sh /opt/supabase >/dev/null && cd /opt/supabase && docker compose up -d --force-recreate functions 2>&1 | tail -1'
  else echo "No function changes."; fi
  deploy/vps/publish-vps.sh
fi

if [ "$WHAT" != "--vps" ]; then
  say "Campus (test copy)"
  edms-publish >/dev/null && echo "Portal published (http://localhost:8080)."
  echo "If this release changes the database or functions, run on campus:"
  echo "  cd /opt/nnp-edms && sudo deploy/apply-migrations.sh /opt/supabase"
  echo "  sudo deploy/sync-functions.sh /opt/supabase && cd /opt/supabase && sudo docker compose up -d --force-recreate functions"
fi
say "Released $HEAD"
