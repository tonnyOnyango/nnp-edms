-- Formative assessments need the unit's documents first.
--
-- A trainer adds or submits a formative assessment paper for a unit only
-- after uploading, for that unit and term, the unit documents the
-- administrator requires: by default the Learning Plan and the Course
-- Outline. A document counts once uploaded (any state but rejected); a
-- rejected one must be uploaded again. Papers already submitted are not
-- affected; a draft or returned paper can't be submitted while one is missing.

BEGIN;

ALTER TABLE public.assessment_settings
  ADD COLUMN IF NOT EXISTS required_unit_docs text[] NOT NULL DEFAULT ARRAY['Learning Plan', 'Course Outline'];
ALTER TABLE public.assessment_settings DROP CONSTRAINT IF EXISTS assessment_settings_required_unit_docs;
ALTER TABLE public.assessment_settings ADD CONSTRAINT assessment_settings_required_unit_docs
  CHECK (required_unit_docs <@ ARRAY['Learning Plan', 'Course Outline']);

-- The required unit documents this trainer has not uploaded for this unit and term.
CREATE OR REPLACE FUNCTION public.missing_unit_docs(_trainer uuid, _year integer, _term text, _unit text)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(array_agg(r.doc ORDER BY r.ord), '{}')
    FROM public.assessment_settings s, unnest(s.required_unit_docs) WITH ORDINALITY AS r(doc, ord)
   WHERE s.id = 1
     AND NOT EXISTS (
       SELECT 1 FROM public.documents d
        WHERE d.trainer_id = _trainer AND d.session_year = _year AND d.session_term = _term
          AND public.normalize_unit_code(d.unit_code) = public.normalize_unit_code(_unit)
          AND d.document_type::text = r.doc AND d.status <> 'REJECTED');
$$;
REVOKE ALL ON FUNCTION public.missing_unit_docs(uuid, integer, text, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assessment_tools_unit_docs_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  missing text[];
BEGIN
  -- On adding a paper, and on submitting (or resubmitting) one.
  IF TG_OP = 'UPDATE' AND NOT (NEW.status = 'SUBMITTED' AND OLD.status IN ('DRAFT', 'RETURNED')) THEN
    RETURN NEW;
  END IF;
  missing := public.missing_unit_docs(NEW.trainer_id, NEW.session_year, NEW.session_term, NEW.unit_code);
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'Upload the % for % first (My documents). Formative assessments follow the unit''s documents.',
      array_to_string(missing, ' and '), NEW.unit_code USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_zz_unit_docs ON public.assessment_tools;
CREATE TRIGGER guard_zz_unit_docs BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_unit_docs_guard();

COMMIT;
