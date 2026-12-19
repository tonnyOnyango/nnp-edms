#!/bin/sh
# Build the ADAMS portal for the VPS and put it live there, from the machine
# that holds the code (the campus server). No sudo needed here.
#
#   deploy/vps/publish-vps.sh
#
# Settings (environment, defaults for Nyamira):
#   VPS      ssh target                  root@191.215.44.237
#   VPS_KEY  ssh key                     ~/.ssh/adams_vps
#   API_URL  the VPS data service        https://adams-api.nyamirapoly.cloud
#   SITE_URL the VPS portal (for output) https://adams.nyamirapoly.cloud
#
# The public (anon) key is read from the VPS's Supabase settings at build
# time. The campus build in dist/ and /var/www/edms is left untouched.
set -eu
VPS="${VPS:-root@191.215.44.237}"
VPS_KEY="${VPS_KEY:-$HOME/.ssh/adams_vps}"
API_URL="${API_URL:-https://adams-api.nyamirapoly.cloud}"
SITE_URL="${SITE_URL:-https://adams.nyamirapoly.cloud}"
OUT="${OUT:-dist-vps}"
SSH="ssh -i $VPS_KEY -o IdentitiesOnly=yes -o IdentityAgent=none -o BatchMode=yes"

cd "$(dirname "$0")/../.."
ANON="$($SSH "$VPS" 'grep ^ANON_KEY= /opt/supabase/.env | cut -d= -f2-')"
[ -n "$ANON" ] || { echo "Could not read ANON_KEY from $VPS" >&2; exit 1; }

# Variables already set take priority over .env.production.local.
VITE_SUPABASE_URL="$API_URL" \
VITE_SUPABASE_PUBLISHABLE_KEY="$ANON" \
VITE_SUPABASE_PROJECT_ID=self-hosted \
VITE_AUTH_MODE=supabase \
  npx vite build --outDir "$OUT" --emptyOutDir --logLevel warn

grep -rqF "$API_URL" "$OUT/assets" || { echo "Build does not contain $API_URL; not publishing." >&2; exit 1; }
rsync -a --delete -e "$SSH" "$OUT/" "$VPS:/var/www/adams/"
$SSH "$VPS" "chown -R root:root /var/www/adams; echo $(git rev-parse --short HEAD) > /opt/nnp-edms/.adams-version"
echo "Live at $SITE_URL ($(git rev-parse --short HEAD))"
