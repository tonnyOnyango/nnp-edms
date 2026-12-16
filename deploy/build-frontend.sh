#!/usr/bin/env bash
# Build the React app for the campus server.
# Needs .env.production.local in the repo root (gitignored), for example:
#   VITE_SUPABASE_URL=https://api.edms.example.ac.ke
#   VITE_SUPABASE_PUBLISHABLE_KEY=<ANON_KEY from the Supabase server's .env>
#   VITE_SUPABASE_PROJECT_ID=self-hosted
#   VITE_AUTH_MODE=supabase
# Vite gives .env.production.local priority over the committed .env, which
# keeps pointing at Lovable Cloud for Lovable's own builds.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.production.local ] || { echo "Create .env.production.local first (see the comment at the top of this script)." >&2; exit 1; }
grep -q "^VITE_SUPABASE_URL=" .env.production.local || { echo "VITE_SUPABASE_URL missing from .env.production.local" >&2; exit 1; }
# package-lock.json lags behind bun.lock (Lovable uses bun), so use install, not ci.
npm install --no-audit --no-fund
npm run build
echo "Built into dist/. Copy it to the web server, for example:"
echo "  rsync -av --delete dist/ user@webserver:/var/www/edms/"
