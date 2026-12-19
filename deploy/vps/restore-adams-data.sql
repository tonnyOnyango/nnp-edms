-- Restore ADAMS's data from a nightly adams-data.sql.gz onto an ADAMS install
-- whose tables already exist (fresh install: deploy/apply-migrations.sh).
-- Replaces ALL ADAMS data. Run as supabase_admin, with the dump unzipped to
-- /tmp/adams-restore/adams-data.sql inside the db container:
--   docker cp adams-data.sql supabase-db:/tmp/adams-restore/
--   docker exec -i supabase-db psql -U supabase_admin -d postgres < restore-adams-data.sql
-- Ends with COMMIT; change it to ROLLBACK for a test run.
\set ON_ERROR_STOP 1
BEGIN;
SET session_replication_role = replica;
DO $$
DECLARE t text;
BEGIN
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO t
  FROM pg_tables
  WHERE schemaname IN ('public', 'auth', 'storage')
    AND (schemaname, tablename) NOT IN (('auth', 'schema_migrations'), ('storage', 'migrations'));
  EXECUTE 'TRUNCATE ' || t || ' CASCADE';
END $$;
\i /tmp/adams-restore/adams-data.sql
SET session_replication_role = origin;
COMMIT;
