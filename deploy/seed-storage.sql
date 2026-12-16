-- Storage buckets the app expects. Safe to run more than once.
-- `documents` and `signatures` are created by the migrations; `templates` and
-- `backups` were created by hand on Lovable Cloud, so a fresh install needs
-- this file. Their access rules (RLS) come from the migrations.
INSERT INTO storage.buckets (id, name, public) VALUES
  ('documents',  'documents',  false),
  ('signatures', 'signatures', true),
  ('templates',  'templates',  false),
  ('backups',    'backups',    false)
ON CONFLICT (id) DO NOTHING;
