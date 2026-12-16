#!/usr/bin/env bash
# Copy this repo's Edge Functions into a self-hosted Supabase install and
# wire in the NNP settings. Safe to re-run after every git pull.
#
#   Usage: deploy/sync-functions.sh /opt/supabase
#
# /opt/supabase is the folder that holds Supabase's docker-compose.yml.
set -euo pipefail

SB_DIR="${1:?Usage: deploy/sync-functions.sh /path/to/supabase/docker}"
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
FN_SRC="$REPO_DIR/supabase/functions"
FN_DST="$SB_DIR/volumes/functions"
MAIN="$FN_DST/main/index.ts"

[ -f "$SB_DIR/docker-compose.yml" ] || { echo "No docker-compose.yml in $SB_DIR" >&2; exit 1; }
[ -f "$MAIN" ] || { echo "No router at $MAIN (is this the Supabase docker folder?)" >&2; exit 1; }

# 1. Copy every function folder, plus _shared. The router (main/) is left alone.
count=0
for dir in "$FN_SRC"/*/; do
  name="$(basename "$dir")"
  [ "$name" = "main" ] && continue
  rm -rf "${FN_DST:?}/$name"
  cp -r "$dir" "$FN_DST/$name"
  count=$((count + 1))
done
echo "Copied $count function folders into $FN_DST"

# 2. Let a few functions skip the router's JWT check. Supabase's hosted
#    platform reads verify_jwt=false from supabase/config.toml; the self-hosted
#    router only has one global switch, so we add an allowlist.
if grep -q "NNP_PUBLIC_FUNCTIONS" "$MAIN"; then
  echo "Router already patched"
else
  grep -q "^const VERIFY_JWT = " "$MAIN" || { echo "Router layout changed: VERIFY_JWT line not found. Patch by hand (see deploy/README.md)." >&2; exit 1; }
  grep -q "if (req.method !== 'OPTIONS' && VERIFY_JWT) {" "$MAIN" || { echo "Router layout changed: JWT check not found. Patch by hand (see deploy/README.md)." >&2; exit 1; }
  cp "$MAIN" "$MAIN.orig"
  sed -i "/^const VERIFY_JWT = /a\\
// NNP EDMS: functions that check access themselves (verification links, cron).\\
const NNP_PUBLIC_FUNCTIONS = new Set((Deno.env.get('NNP_PUBLIC_FUNCTIONS') ?? '').split(',').map((s) => s.trim()).filter(Boolean))" "$MAIN"
  sed -i "s/if (req.method !== 'OPTIONS' \&\& VERIFY_JWT) {/if (req.method !== 'OPTIONS' \&\& VERIFY_JWT \&\& !NNP_PUBLIC_FUNCTIONS.has(service_name)) {/" "$MAIN"
  echo "Patched router (backup at $MAIN.orig)"
fi

# 3. Compose override that loads .env.functions and turns JWT checks on.
cp "$REPO_DIR/deploy/docker-compose.nnp.yml" "$SB_DIR/docker-compose.nnp.yml"
if [ -f "$SB_DIR/.env" ] && ! grep -q "docker-compose.nnp.yml" "$SB_DIR/.env"; then
  if grep -q "^COMPOSE_FILE=" "$SB_DIR/.env"; then
    sed -i 's/^COMPOSE_FILE=\(.*\)$/COMPOSE_FILE=\1:docker-compose.nnp.yml/' "$SB_DIR/.env"
  else
    echo "COMPOSE_FILE=docker-compose.yml:docker-compose.nnp.yml" >> "$SB_DIR/.env"
  fi
  echo "Added docker-compose.nnp.yml to COMPOSE_FILE in $SB_DIR/.env"
fi

# 4. Secrets file for the functions (never committed).
if [ ! -f "$SB_DIR/.env.functions" ]; then
  cp "$REPO_DIR/deploy/functions.env.example" "$SB_DIR/.env.functions"
  chmod 600 "$SB_DIR/.env.functions"
  echo "Created $SB_DIR/.env.functions: fill it in, then recreate the functions container"
fi

echo "Done. Apply with: cd $SB_DIR && docker compose up -d --force-recreate functions"
