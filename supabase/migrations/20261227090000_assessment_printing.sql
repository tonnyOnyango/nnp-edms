-- Formative assessments: what the Exam Office needs to plan printing.
--
-- * Special printing needs: a switch on each assessment, with the trainer's
--   explanation (e.g. "print the drawing on page 3 in colour"). Paper size is
--   left to the Exam Office.
-- * Page count per paper: the app reads it from the PDF, or from the Word
--   file's saved page count; where it can't, the trainer enters it. A tool is
--   submitted only when every paper has a page count, so the Exam Office's
--   estimate of pages to print is complete.

BEGIN;

ALTER TABLE public.assessment_tools
  ADD COLUMN IF NOT EXISTS special_printing boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS printing_notes text;

CREATE OR REPLACE FUNCTION public.assessment_tools_printing()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.printing_notes := NULLIF(trim(NEW.printing_notes), '');
  IF NOT NEW.special_printing THEN
    NEW.printing_notes := NULL;
  ELSIF NEW.printing_notes IS NULL THEN
    RAISE EXCEPTION 'Explain the special printing needs, or switch them off.' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS printing ON public.assessment_tools;
CREATE TRIGGER printing BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_printing();

-- Submitting now also needs a page count on every paper.
CREATE OR REPLACE FUNCTION public.submit_assessment_tool(p_tool_id uuid)
RETURNS public.assessment_tools
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  missing text[] := '{}';
  has_tool boolean; has_guide boolean; has_list boolean;
  no_pages boolean;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id FOR UPDATE;
  IF NOT FOUND OR t.trainer_id <> auth.uid() THEN
    RAISE EXCEPTION 'Assessment not found.' USING ERRCODE = '42501';
  END IF;
  IF t.status NOT IN ('DRAFT', 'RETURNED') THEN
    RAISE EXCEPTION '% is already submitted.', t.code || t.number USING ERRCODE = '23514';
  END IF;
  IF NOT public.can_edit_assessment_tool(t.id) THEN
    RAISE EXCEPTION 'Formative assessment submissions are not open for this term.' USING ERRCODE = '23514';
  END IF;

  SELECT bool_or(kind = 'CANDIDATE_TOOL'), bool_or(kind = 'ASSESSOR_GUIDE'), bool_or(kind = 'CHECKLIST'),
         bool_or(pages IS NULL)
    INTO has_tool, has_guide, has_list, no_pages
    FROM public.assessment_tool_files WHERE tool_id = t.id;
  IF NOT coalesce(has_tool, false) THEN missing := array_append(missing, 'the candidate''s tool'); END IF;
  IF t.category = 'WRITTEN' AND NOT coalesce(has_guide, false) THEN missing := array_append(missing, 'the assessor''s guide'); END IF;
  IF t.category <> 'WRITTEN' AND NOT coalesce(has_list, false) THEN
    missing := array_append(missing, CASE WHEN t.category = 'ORAL' THEN 'the oral checklist' ELSE 'the observation checklist' END);
  END IF;
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'Attach % before submitting.', array_to_string(missing, ' and ') USING ERRCODE = '23514';
  END IF;
  IF coalesce(no_pages, false) THEN
    RAISE EXCEPTION 'Enter the number of pages for each paper before submitting.' USING ERRCODE = '23514';
  END IF;

  PERFORM set_config('nnp.assessment_status', 'on', true);
  UPDATE public.assessment_tools SET status = 'SUBMITTED', submitted_at = now()
   WHERE id = t.id RETURNING * INTO t;
  PERFORM set_config('nnp.assessment_status', '', true);

  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_TOOL_SUBMITTED', auth.uid(), jsonb_build_object(
    'tool_id', t.id, 'tool', t.code || t.number, 'unit_code', t.unit_code,
    'class_code', t.class_code, 'candidates', t.candidates, 'demo', t.demo));
  RETURN t;
END;
$$;
REVOKE ALL ON FUNCTION public.submit_assessment_tool(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.submit_assessment_tool(uuid) TO authenticated;

COMMIT;
