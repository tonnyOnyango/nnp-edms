-- Bulk approval: a per-role switch the system admin controls, and a queue so
-- IQAO and DP bulk signing runs on the server in the background.
--
-- * bulk_approval_settings: one row per approving role. HOD starts OFF (HODs
--   are the first real check and should open each document), IQA and
--   DP_ACADEMICS start ON. Only SUPER_ADMIN can change them.
-- * approval_jobs / approval_job_items: a queued bulk approval. The approver
--   creates it through the bulk-approval function (which checks the switch);
--   the server signs the documents one by one. Approvers read their own jobs;
--   nobody writes to these tables directly.

-- ---------------------------------------------------------------- settings
CREATE TABLE IF NOT EXISTS public.bulk_approval_settings (
  role public.app_role PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bulk_approval_roles CHECK (role IN ('HOD', 'IQA', 'DP_ACADEMICS'))
);

INSERT INTO public.bulk_approval_settings (role, enabled) VALUES
  ('HOD', false), ('IQA', true), ('DP_ACADEMICS', true)
ON CONFLICT (role) DO NOTHING;

ALTER TABLE public.bulk_approval_settings ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.bulk_approval_settings TO authenticated;
GRANT UPDATE (enabled, updated_by, updated_at) ON public.bulk_approval_settings TO authenticated;
GRANT ALL ON public.bulk_approval_settings TO service_role;

DROP POLICY IF EXISTS "Signed-in users read bulk approval settings" ON public.bulk_approval_settings;
CREATE POLICY "Signed-in users read bulk approval settings" ON public.bulk_approval_settings
  FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "System admin changes bulk approval settings" ON public.bulk_approval_settings;
CREATE POLICY "System admin changes bulk approval settings" ON public.bulk_approval_settings
  FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role));

CREATE OR REPLACE FUNCTION public.stamp_bulk_setting()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS stamp_bulk_setting ON public.bulk_approval_settings;
CREATE TRIGGER stamp_bulk_setting BEFORE UPDATE ON public.bulk_approval_settings
  FOR EACH ROW EXECUTE FUNCTION public.stamp_bulk_setting();

-- ---------------------------------------------------------------- queue
CREATE TABLE IF NOT EXISTS public.approval_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  approver_id uuid NOT NULL,
  role public.app_role NOT NULL,
  target_status public.document_status NOT NULL,
  label text,
  total int NOT NULL DEFAULT 0,
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED', 'RUNNING', 'DONE', 'CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  heartbeat_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS approval_jobs_approver_idx ON public.approval_jobs (approver_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.approval_job_items (
  id bigserial PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES public.approval_jobs(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  expected_status public.document_status NOT NULL,
  state text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'WORKING', 'DONE', 'FAILED', 'SKIPPED')),
  message text,
  attempts int NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  processed_at timestamptz,
  UNIQUE (job_id, document_id)
);
CREATE INDEX IF NOT EXISTS approval_job_items_pending_idx ON public.approval_job_items (job_id, state);

ALTER TABLE public.approval_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_job_items ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.approval_jobs, public.approval_job_items TO authenticated;
GRANT ALL ON public.approval_jobs, public.approval_job_items TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.approval_job_items_id_seq TO service_role;

DROP POLICY IF EXISTS "Approvers read their own jobs" ON public.approval_jobs;
CREATE POLICY "Approvers read their own jobs" ON public.approval_jobs
  FOR SELECT TO authenticated
  USING (approver_id = auth.uid() OR public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role));

DROP POLICY IF EXISTS "Approvers read their own job items" ON public.approval_job_items;
CREATE POLICY "Approvers read their own job items" ON public.approval_job_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.approval_jobs j WHERE j.id = job_id
      AND (j.approver_id = auth.uid() OR public.has_role(auth.uid(), 'SUPER_ADMIN'::public.app_role))
  ));

-- Hands the next documents of a job to one worker. SKIP LOCKED means two
-- workers never sign the same document; items stuck WORKING for 5 minutes
-- (a worker that died) are handed out again, up to 3 attempts.
CREATE OR REPLACE FUNCTION public.claim_approval_items(_job uuid, _limit int)
RETURNS SETOF public.approval_job_items
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.approval_job_items i
     SET state = 'WORKING', claimed_at = now(), attempts = i.attempts + 1
   WHERE i.id IN (
     SELECT id FROM public.approval_job_items
      WHERE job_id = _job
        AND (state = 'PENDING' OR (state = 'WORKING' AND claimed_at < now() - interval '5 minutes'))
        AND attempts < 3
      ORDER BY id
      LIMIT GREATEST(_limit, 1)
      FOR UPDATE SKIP LOCKED)
  RETURNING i.*;
$$;
REVOKE ALL ON FUNCTION public.claim_approval_items(uuid, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_approval_items(uuid, int) TO service_role;

-- Live progress for the approver's screen.
CREATE OR REPLACE FUNCTION public.approval_job_progress(_job uuid)
RETURNS TABLE (pending int, done int, failed int, skipped int)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  SELECT count(*) FILTER (WHERE state IN ('PENDING', 'WORKING'))::int,
         count(*) FILTER (WHERE state = 'DONE')::int,
         count(*) FILTER (WHERE state = 'FAILED')::int,
         count(*) FILTER (WHERE state = 'SKIPPED')::int
    FROM public.approval_job_items WHERE job_id = _job;
$$;
GRANT EXECUTE ON FUNCTION public.approval_job_progress(uuid) TO authenticated, service_role;

ALTER TABLE public.approval_jobs REPLICA IDENTITY FULL;
