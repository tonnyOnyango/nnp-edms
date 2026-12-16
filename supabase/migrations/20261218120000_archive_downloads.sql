-- Approved-documents archive downloads (HODs, IQAO, DP, system admin).
--
-- 1. download_tickets: one-time links (valid 5 minutes) so the browser's own
--    download manager can fetch a ZIP straight to disk. Only server functions
--    use this table.
-- 2. approved_archive_summary(): approved documents per trainer for one
--    training session, counted in the database (fast, and not limited to the
--    first 1000 rows). It runs with the caller's own rights, so a HOD only
--    sees the departments they head and demo/real data stay apart.
--
-- Runs as one transaction: if any statement fails, nothing is applied.
BEGIN;

CREATE TABLE IF NOT EXISTS public.download_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  params jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
  used_at timestamptz
);
CREATE INDEX IF NOT EXISTS download_tickets_expires_idx ON public.download_tickets (expires_at);
ALTER TABLE public.download_tickets ENABLE ROW LEVEL SECURITY;
-- No policies: signed-in users can't read or write tickets; server functions can.
REVOKE ALL ON public.download_tickets FROM anon, authenticated;

-- Speeds up "approved documents of a department in a session".
CREATE INDEX IF NOT EXISTS documents_archive_lookup_idx
  ON public.documents (department, session_year, session_term, trainer_id)
  WHERE status IN ('DP_APPROVED', 'ARCHIVED', 'EXPORTED');

CREATE OR REPLACE FUNCTION public.approved_archive_summary(_year int, _term text, _department text DEFAULT NULL)
RETURNS TABLE (department text, trainer_id uuid, trainer_name text, pf_number text, section text, documents bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT d.department, d.trainer_id,
         coalesce(p.full_name, 'Unknown trainer'), p.pf_number, p.section,
         count(*)
  FROM public.documents d
  LEFT JOIN public.profiles p ON p.user_id = d.trainer_id
  WHERE d.session_year = _year
    AND d.session_term = _term
    AND d.status IN ('DP_APPROVED', 'ARCHIVED', 'EXPORTED')
    AND (_department IS NULL OR d.department = _department)
  GROUP BY d.department, d.trainer_id, p.full_name, p.pf_number, p.section
  ORDER BY d.department, 3;
$$;
REVOKE ALL ON FUNCTION public.approved_archive_summary(int, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.approved_archive_summary(int, text, text) TO authenticated;

COMMIT;
