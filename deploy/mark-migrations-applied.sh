#!/usr/bin/env bash
# After restoring a Lovable Cloud backup, record every current migration as
# applied so that apply-migrations.sh later runs only NEW ones.
#   Usage: deploy/mark-migrations-applied.sh /opt/supabase
set -euo pipefail
SB_DIR="${1:?Usage: deploy/mark-migrations-applied.sh /path/to/supabase/docker}"
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$SB_DIR"
{
  echo "CREATE TABLE IF NOT EXISTS public.nnp_applied_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());"
  echo "ALTER TABLE public.nnp_applied_migrations ENABLE ROW LEVEL SECURITY;"
  for file in "$REPO_DIR"/supabase/migrations/*.sql; do
    echo "INSERT INTO public.nnp_applied_migrations(name) VALUES ('$(basename "$file")') ON CONFLICT DO NOTHING;"
  done
} | docker compose exec -T db psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres
echo "Recorded $(ls "$REPO_DIR"/supabase/migrations/*.sql | wc -l) migrations as applied."
