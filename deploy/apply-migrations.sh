#!/usr/bin/env bash
# Apply supabase/migrations/*.sql in order to the self-hosted database.
# Use it for a NEW, empty install (for example another institution) and for
# schema changes made later in Lovable. Do NOT run it right after restoring a
# Lovable Cloud backup: the backup already contains these migrations.
#
#   Usage: deploy/apply-migrations.sh /opt/supabase            # all files not yet applied
#          deploy/apply-migrations.sh /opt/supabase --list     # show what would run
#
# Applied files are recorded in public.nnp_applied_migrations.
set -euo pipefail

SB_DIR="${1:?Usage: deploy/apply-migrations.sh /path/to/supabase/docker [--list]}"
MODE="${2:-}"
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$SB_DIR"

psql_db() { docker compose exec -T db psql -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

psql_db -q -c "CREATE TABLE IF NOT EXISTS public.nnp_applied_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()); ALTER TABLE public.nnp_applied_migrations ENABLE ROW LEVEL SECURITY;"

applied="$(psql_db -At -c 'SELECT name FROM public.nnp_applied_migrations')"

for file in "$REPO_DIR"/supabase/migrations/*.sql; do
  name="$(basename "$file")"
  if grep -qxF "$name" <<<"$applied"; then continue; fi
  if [ "$MODE" = "--list" ]; then echo "pending: $name"; continue; fi
  echo "applying: $name"
  # Each file runs as Lovable ran it (no wrapping transaction: some files add
  # enum values and use them right away). psql stops at the first error.
  psql_db -q < "$file"
  psql_db -q -c "INSERT INTO public.nnp_applied_migrations(name) VALUES ('$name');"
done

if [ "$MODE" != "--list" ]; then
  psql_db -q < "$REPO_DIR/deploy/seed-storage.sql"
  echo "Migrations and storage buckets are up to date."
fi
