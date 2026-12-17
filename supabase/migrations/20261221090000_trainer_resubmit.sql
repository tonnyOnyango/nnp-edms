-- Resubmitting a rejected document.
--
-- Trainers have no UPDATE rule on documents, so the app's resubmission (one
-- record kept across rejection and correction) was silently refused: no
-- resubmission has ever been saved. Instead of a broad UPDATE rule, trainers
-- get one narrow function: only their own document, only while it is
-- REJECTED, and only the details a trainer may correct. The corrected PDF is
-- uploaded to Drive first (gdrive-upload, in place over the rejected file).

CREATE OR REPLACE FUNCTION public.resubmit_document(
  p_document_id uuid,
  p_details jsonb DEFAULT '{}'::jsonb,
  p_note text DEFAULT NULL
)
RETURNS public.documents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  d public.documents;
  j jsonb := coalesce(p_details, '{}'::jsonb);
BEGIN
  SELECT * INTO d FROM public.documents WHERE id = p_document_id FOR UPDATE;
  IF NOT FOUND OR d.trainer_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Document not found' USING ERRCODE = '42501';
  END IF;
  IF d.status <> 'REJECTED' THEN
    RAISE EXCEPTION 'Only a rejected document can be resubmitted (this one is %).', d.status USING ERRCODE = '22023';
  END IF;
  IF NOT public.is_account_approved(auth.uid()) THEN
    RAISE EXCEPTION 'Your account is waiting for approval.' USING ERRCODE = '42501';
  END IF;

  UPDATE public.documents SET
    status            = 'SUBMITTED',
    submitted_at      = now(),
    version           = coalesce(d.version, 1) + 1,
    resubmission_note = nullif(left(trim(coalesce(p_note, '')), 500), ''),
    rejection_reason  = NULL,
    return_note       = NULL,
    returned_at       = NULL,
    returned_by       = NULL,
    signed_file_url   = NULL,
    -- The corrected copy starts the approval chain again.
    hod_approved_at = NULL, hod_approved_by = NULL, hod_signature_url = NULL, hod_stamp_url = NULL,
    iqa_reviewed_at = NULL, iqa_reviewed_by = NULL, iqa_signature_url = NULL, iqa_stamp_url = NULL,
    dp_approved_at  = NULL, dp_approved_by  = NULL, dp_signature_url  = NULL, dp_stamp_url  = NULL,
    -- Details the trainer may correct (absent keys keep their value).
    file_name         = CASE WHEN j ? 'file_name' THEN coalesce(j->>'file_name', d.file_name) ELSE d.file_name END,
    assignment_id     = CASE WHEN j ? 'assignment_id' THEN (j->>'assignment_id')::uuid ELSE d.assignment_id END,
    document_type     = CASE WHEN j ? 'document_type' THEN (j->>'document_type')::document_type ELSE d.document_type END,
    submission_type   = CASE WHEN j ? 'submission_type' THEN (j->>'submission_type')::submission_type ELSE d.submission_type END,
    week_number       = CASE WHEN j ? 'week_number' THEN (j->>'week_number')::int ELSE d.week_number END,
    session_index     = CASE WHEN j ? 'session_index' THEN (j->>'session_index')::int ELSE d.session_index END,
    sessions_per_week = CASE WHEN j ? 'sessions_per_week' THEN (j->>'sessions_per_week')::int ELSE d.sessions_per_week END,
    unit_code         = CASE WHEN j ? 'unit_code' THEN j->>'unit_code' ELSE d.unit_code END,
    unit_name         = CASE WHEN j ? 'unit_name' THEN j->>'unit_name' ELSE d.unit_name END,
    class_code        = CASE WHEN j ? 'class_code' THEN j->>'class_code' ELSE d.class_code END,
    term_number       = CASE WHEN j ? 'term_number' THEN (j->>'term_number')::int ELSE d.term_number END,
    course_type       = CASE WHEN j ? 'course_type' THEN j->>'course_type' ELSE d.course_type END,
    module_number     = CASE WHEN j ? 'module_number' THEN (j->>'module_number')::int ELSE d.module_number END,
    course_id         = CASE WHEN j ? 'course_id' THEN (j->>'course_id')::uuid ELSE d.course_id END
  WHERE id = p_document_id
  RETURNING * INTO d;

  -- The rejection notice has been dealt with.
  UPDATE public.notifications SET read_at = now()
   WHERE document_id = p_document_id AND user_id = auth.uid() AND kind = 'REJECTED' AND read_at IS NULL;

  RETURN d;
END;
$$;

REVOKE ALL ON FUNCTION public.resubmit_document(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resubmit_document(uuid, jsonb, text) TO authenticated;

-- Modular is the default course type.
ALTER TABLE public.unit_session_config ALTER COLUMN course_type SET DEFAULT 'MODULAR';
