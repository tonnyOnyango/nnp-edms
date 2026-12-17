-- Formative assessment, step 2: trainers submit assessment tools.
--
-- A tool is one formative assessment for one unit and class in a term, coded
-- FT (written), FP (practical), FO (oral) or FOP (combined oral and practical)
-- and numbered FT1, FT2, ... per unit, class and term. Which codes a unit takes:
--   Level 5 and above: FT for every unit; core units also FP (equal counts).
--   Level 4 and below: FO for basic and common units; core units one combined
--     FOP paper (Section A oral, then the practical), as in summative. The trainer gives the date it will be given and
-- the number of candidates, and uploads its papers as PDF or Word (.docx)
-- files. Nothing is signed on these papers; the committee's comments (step 3)
-- are kept in the app and added to the end of the file when downloaded:
--   Candidate's tool (the question paper), copies = candidates + spare
--   Assessor's guide (marking scheme, written only), 1 copy
--   Checklist (observation or oral checklist, one per candidate), copies = candidates
-- Required papers (all of them): FT = tool + guide; FP, FO and FOP = tool +
-- checklist. Copies are the trainer's to change.
--
-- Papers are kept in a private bucket on this server ('assessment-vault'), not
-- in Google Drive. Who may open them is decided by can_view_assessment_tool(),
-- which later steps widen (committee, HOD, IQAO, DP, Exam Officer).
--
-- Rules the database keeps, whatever the screen does:
--   * only while a formative period for that term is open (fixes after a
--     return are allowed later);
--   * the unit must be one of the trainer's units for that term, with its type
--     and level set; the category must fit them (oral up to Level 4, written
--     from Level 5, practical only for core units);
--   * a person in a department with sections must have chosen a section;
--   * numbers are given by the database: the lowest free one;
--   * submitted means all required papers are attached.
-- Once submitted, a tool is view-only for the trainer: no changes, no new
-- papers, no withdrawing, no second submission. Drafts can be changed or
-- deleted while the period is open. A tool the committee returns (step 3)
-- opens again for the trainer to fix and submit.

BEGIN;

-- 1. Tools ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assessment_tools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo boolean NOT NULL DEFAULT false,
  period_id uuid NOT NULL REFERENCES public.assessment_periods(id),
  unit_config_id uuid REFERENCES public.unit_session_config(id) ON DELETE SET NULL,
  trainer_id uuid NOT NULL,
  department text NOT NULL,
  section text,
  course_id uuid REFERENCES public.courses(id),
  unit_code text NOT NULL,
  unit_name text,
  class_code text NOT NULL,
  unit_type text NOT NULL CHECK (unit_type IN ('BASIC', 'COMMON', 'CORE')),
  level integer NOT NULL,
  session_year integer NOT NULL,
  session_term text NOT NULL,
  category text NOT NULL CHECK (category IN ('ORAL', 'WRITTEN', 'PRACTICAL', 'ORAL_PRACTICAL')),
  code text NOT NULL CHECK (code IN ('FO', 'FT', 'FP', 'FOP')),
  number integer NOT NULL CHECK (number > 0),
  covers text,
  administer_on date NOT NULL,
  candidates integer NOT NULL CHECK (candidates BETWEEN 1 AND 500),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'RETURNED')),
  submitted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_tools_one_number
    UNIQUE (demo, unit_code, class_code, session_year, session_term, code, number)
);
CREATE INDEX IF NOT EXISTS assessment_tools_trainer ON public.assessment_tools (trainer_id, session_year, session_term);
CREATE INDEX IF NOT EXISTS assessment_tools_department ON public.assessment_tools (demo, department, session_year, session_term);
ALTER TABLE public.assessment_tools ENABLE ROW LEVEL SECURITY;

-- Papers attached to a tool: one current file per kind. Replacing a paper
-- keeps the earlier file in the vault (its path carries the version).
CREATE TABLE IF NOT EXISTS public.assessment_tool_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id uuid NOT NULL REFERENCES public.assessment_tools(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('CANDIDATE_TOOL', 'ASSESSOR_GUIDE', 'CHECKLIST')),
  storage_path text NOT NULL,
  file_name text NOT NULL,
  size_bytes bigint,
  pages integer CHECK (pages IS NULL OR pages > 0),
  copies integer NOT NULL CHECK (copies BETWEEN 0 AND 1000),
  version integer NOT NULL DEFAULT 1,
  uploaded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_tool_files_one_per_kind UNIQUE (tool_id, kind)
);
ALTER TABLE public.assessment_tool_files ENABLE ROW LEVEL SECURITY;

-- 2. Who may see a tool and its papers -----------------------------------------
-- Step 2: the trainer; the HOD of the department once it is submitted; the
-- system administrator (own side only). Later steps add the others.
CREATE OR REPLACE FUNCTION public.can_view_assessment_tool(_tool_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessment_tools t
     WHERE t.id = _tool_id
       AND (
         t.trainer_id = auth.uid()
         OR (t.demo = public.demo_caller() AND (
               public.has_role(auth.uid(), 'SUPER_ADMIN'::app_role)
               OR (t.status <> 'DRAFT' AND public.hod_manages(auth.uid(), t.department))
             ))
       )
  );
$$;
REVOKE ALL ON FUNCTION public.can_view_assessment_tool(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_view_assessment_tool(uuid) TO authenticated, service_role;

-- True when the signed-in person may still change this tool and its papers.
CREATE OR REPLACE FUNCTION public.can_edit_assessment_tool(_tool_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.assessment_tools t
      JOIN public.assessment_periods p ON p.id = t.period_id
     WHERE t.id = _tool_id
       AND t.trainer_id = auth.uid()
       AND (t.status = 'RETURNED'
            OR (t.status = 'DRAFT' AND p.status = 'OPEN'
                AND p.opens_at <= now() AND (p.closes_at IS NULL OR p.closes_at >= now())))
  );
$$;
REVOKE ALL ON FUNCTION public.can_edit_assessment_tool(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_edit_assessment_tool(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS "See assessment tools" ON public.assessment_tools;
-- The trainer test is on the row itself so a trainer can read back the row
-- they are inserting (the function cannot see it yet).
CREATE POLICY "See assessment tools" ON public.assessment_tools
  FOR SELECT TO authenticated
  USING (trainer_id = auth.uid() OR (SELECT public.can_view_assessment_tool(id)));
DROP POLICY IF EXISTS "Trainers add assessment tools" ON public.assessment_tools;
CREATE POLICY "Trainers add assessment tools" ON public.assessment_tools
  FOR INSERT TO authenticated
  WITH CHECK (trainer_id = auth.uid() AND public.is_account_approved(auth.uid()));
DROP POLICY IF EXISTS "Trainers change own assessment tools" ON public.assessment_tools;
CREATE POLICY "Trainers change own assessment tools" ON public.assessment_tools
  FOR UPDATE TO authenticated
  USING ((SELECT public.can_edit_assessment_tool(id)))
  WITH CHECK (trainer_id = auth.uid());
DROP POLICY IF EXISTS "Trainers delete own drafts" ON public.assessment_tools;
CREATE POLICY "Trainers delete own drafts" ON public.assessment_tools
  FOR DELETE TO authenticated
  USING (status = 'DRAFT' AND (SELECT public.can_edit_assessment_tool(id)));

DROP POLICY IF EXISTS "See assessment papers" ON public.assessment_tool_files;
CREATE POLICY "See assessment papers" ON public.assessment_tool_files
  FOR SELECT TO authenticated USING ((SELECT public.can_view_assessment_tool(tool_id)));
DROP POLICY IF EXISTS "Trainers attach papers" ON public.assessment_tool_files;
CREATE POLICY "Trainers attach papers" ON public.assessment_tool_files
  FOR INSERT TO authenticated WITH CHECK ((SELECT public.can_edit_assessment_tool(tool_id)));
DROP POLICY IF EXISTS "Trainers replace papers" ON public.assessment_tool_files;
CREATE POLICY "Trainers replace papers" ON public.assessment_tool_files
  FOR UPDATE TO authenticated
  USING ((SELECT public.can_edit_assessment_tool(tool_id)))
  WITH CHECK ((SELECT public.can_edit_assessment_tool(tool_id)));
DROP POLICY IF EXISTS "Trainers remove papers" ON public.assessment_tool_files;
CREATE POLICY "Trainers remove papers" ON public.assessment_tool_files
  FOR DELETE TO authenticated USING ((SELECT public.can_edit_assessment_tool(tool_id)));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.assessment_tools, public.assessment_tool_files TO authenticated;
GRANT ALL ON public.assessment_tools, public.assessment_tool_files TO service_role;

-- 3. Rules on tools ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assessment_tools_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  cfg public.unit_session_config%ROWTYPE;
  ud public.unit_details%ROWTYPE;
  per public.assessment_periods%ROWTYPE;
  sec text;
  allowed text[];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF uid IS NOT NULL THEN
      INSERT INTO public.audit_logs (action, performed_by, details)
      VALUES ('ASSESSMENT_TOOL_DRAFT_DELETED', uid, jsonb_build_object(
        'tool', OLD.code || OLD.number, 'unit_code', OLD.unit_code, 'class_code', OLD.class_code,
        'status', OLD.status, 'demo', OLD.demo));
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF uid IS NOT NULL THEN NEW.trainer_id := uid; END IF;
    NEW.demo := coalesce(public.is_demo_user(NEW.trainer_id), false);

    SELECT * INTO cfg FROM public.unit_session_config WHERE id = NEW.unit_config_id;
    IF NOT FOUND OR cfg.trainer_id <> NEW.trainer_id THEN
      RAISE EXCEPTION 'Choose one of your units for this term.' USING ERRCODE = '23514';
    END IF;
    NEW.department := cfg.department;
    NEW.course_id := cfg.course_id;
    NEW.unit_code := cfg.unit_code;
    NEW.unit_name := cfg.unit_name;
    NEW.class_code := cfg.class_code;
    NEW.session_year := cfg.session_year;
    NEW.session_term := cfg.session_term;
    IF coalesce(trim(NEW.class_code), '') = '' THEN
      RAISE EXCEPTION 'Add the class code to % in My teaching first.', NEW.unit_code USING ERRCODE = '23514';
    END IF;

    -- Section, where the department has sections.
    SELECT NULLIF(trim(p.section), '') INTO sec FROM public.profiles p WHERE p.user_id = NEW.trainer_id;
    IF sec IS NULL AND EXISTS (SELECT 1 FROM public.department_sections s
                                WHERE s.department = NEW.department AND s.active) THEN
      RAISE EXCEPTION '% has sections. Choose yours in My profile first.', NEW.department USING ERRCODE = '23514';
    END IF;
    NEW.section := sec;

    -- Unit type and level, and the category they allow.
    SELECT * INTO ud FROM public.unit_details
     WHERE unit_code = public.normalize_unit_code(NEW.unit_code) AND demo = NEW.demo;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Set the unit type and level for % first (My teaching).', NEW.unit_code USING ERRCODE = '23514';
    END IF;
    NEW.unit_type := ud.unit_type;
    NEW.level := ud.level;
    allowed := CASE
      WHEN ud.level <= 4 AND ud.unit_type = 'CORE' THEN ARRAY['ORAL_PRACTICAL']
      WHEN ud.level <= 4 THEN ARRAY['ORAL']
      WHEN ud.unit_type = 'CORE' THEN ARRAY['WRITTEN', 'PRACTICAL']
      ELSE ARRAY['WRITTEN'] END;
    IF NOT (NEW.category = ANY (allowed)) THEN
      RAISE EXCEPTION '% is a % unit, Level %: it takes %.',
        NEW.unit_code, initcap(ud.unit_type), ud.level,
        CASE WHEN ud.level <= 4 AND ud.unit_type = 'CORE' THEN 'combined oral and practical (FOP) assessments only'
             WHEN ud.level <= 4 THEN 'oral (FO) assessments only'
             WHEN ud.unit_type = 'CORE' THEN 'written (FT) and practical (FP) assessments'
             ELSE 'written (FT) assessments only' END
        USING ERRCODE = '23514';
    END IF;
    NEW.code := CASE NEW.category WHEN 'ORAL' THEN 'FO' WHEN 'WRITTEN' THEN 'FT'
                                  WHEN 'PRACTICAL' THEN 'FP' ELSE 'FOP' END;

    -- An open formative period for that term.
    SELECT * INTO per FROM public.assessment_periods
     WHERE demo = NEW.demo AND kind = 'FORMATIVE'
       AND session_year = NEW.session_year AND session_term = NEW.session_term;
    IF NOT FOUND OR per.status <> 'OPEN' OR per.opens_at > now()
       OR (per.closes_at IS NOT NULL AND per.closes_at < now()) THEN
      RAISE EXCEPTION 'Formative assessment submissions are not open for this term.' USING ERRCODE = '23514';
    END IF;
    NEW.period_id := per.id;

    -- The lowest free number for this unit, class, term and code.
    PERFORM pg_advisory_xact_lock(hashtext(concat_ws('|', 'tool', NEW.demo, NEW.unit_code, NEW.class_code,
                                                     NEW.session_year, NEW.session_term, NEW.code)));
    SELECT min(n) INTO NEW.number FROM generate_series(1, 1000) n
     WHERE NOT EXISTS (SELECT 1 FROM public.assessment_tools t
                        WHERE t.demo = NEW.demo AND t.unit_code = NEW.unit_code AND t.class_code = NEW.class_code
                          AND t.session_year = NEW.session_year AND t.session_term = NEW.session_term
                          AND t.code = NEW.code AND t.number = n);

    NEW.status := 'DRAFT';
    NEW.submitted_at := NULL;
    NEW.created_at := now();
  ELSE
    -- What the tool is cannot change; withdraw it and add another instead.
    NEW.id := OLD.id; NEW.demo := OLD.demo; NEW.period_id := OLD.period_id;
    NEW.trainer_id := OLD.trainer_id; NEW.department := OLD.department; NEW.section := OLD.section;
    NEW.course_id := OLD.course_id; NEW.unit_code := OLD.unit_code; NEW.unit_name := OLD.unit_name;
    NEW.class_code := OLD.class_code; NEW.unit_type := OLD.unit_type; NEW.level := OLD.level;
    NEW.session_year := OLD.session_year; NEW.session_term := OLD.session_term;
    NEW.category := OLD.category; NEW.code := OLD.code; NEW.number := OLD.number;
    NEW.created_at := OLD.created_at;
    -- Status moves only through submit_assessment_tool() (and later steps' functions).
    IF NEW.status IS DISTINCT FROM OLD.status
       AND coalesce(current_setting('nnp.assessment_status', true), '') <> 'on' THEN
      NEW.status := OLD.status; NEW.submitted_at := OLD.submitted_at;
    END IF;
  END IF;

  IF NEW.administer_on < (now() AT TIME ZONE 'Africa/Nairobi')::date AND
     (TG_OP = 'INSERT' OR NEW.administer_on IS DISTINCT FROM OLD.administer_on) THEN
    RAISE EXCEPTION 'The assessment date has passed. Choose today or a later date.' USING ERRCODE = '23514';
  END IF;
  NEW.covers := NULLIF(trim(NEW.covers), '');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard ON public.assessment_tools;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE OR DELETE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_guard();

-- Papers: the path must sit in the tool's own folder; version counts replacements.
CREATE OR REPLACE FUNCTION public.assessment_tool_files_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cat text;
BEGIN
  IF split_part(NEW.storage_path, '/', 1) <> NEW.tool_id::text THEN
    RAISE EXCEPTION 'The paper must be stored in its tool''s folder.' USING ERRCODE = '23514';
  END IF;
  IF lower(NEW.file_name) !~ '\.(pdf|docx)$' THEN
    RAISE EXCEPTION 'Attach the paper as a PDF or Word (.docx) file.' USING ERRCODE = '23514';
  END IF;
  SELECT category INTO cat FROM public.assessment_tools WHERE id = NEW.tool_id;
  IF NEW.kind = 'ASSESSOR_GUIDE' AND cat <> 'WRITTEN' THEN
    RAISE EXCEPTION 'An assessor''s guide goes with written assessments only.' USING ERRCODE = '23514';
  ELSIF NEW.kind = 'CHECKLIST' AND cat = 'WRITTEN' THEN
    RAISE EXCEPTION 'Written assessments take an assessor''s guide, not a checklist.' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.tool_id := OLD.tool_id; NEW.kind := OLD.kind; NEW.created_at := OLD.created_at;
    IF NEW.storage_path IS DISTINCT FROM OLD.storage_path THEN NEW.version := OLD.version + 1; END IF;
  ELSE
    NEW.version := 1;
  END IF;
  NEW.uploaded_by := coalesce(auth.uid(), NEW.uploaded_by);
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard ON public.assessment_tool_files;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON public.assessment_tool_files
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tool_files_guard();

-- 4. Submit --------------------------------------------------------------------------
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

  SELECT bool_or(kind = 'CANDIDATE_TOOL'), bool_or(kind = 'ASSESSOR_GUIDE'), bool_or(kind = 'CHECKLIST')
    INTO has_tool, has_guide, has_list
    FROM public.assessment_tool_files WHERE tool_id = t.id;
  IF NOT coalesce(has_tool, false) THEN missing := array_append(missing, 'the candidate''s tool'); END IF;
  IF t.category = 'WRITTEN' AND NOT coalesce(has_guide, false) THEN missing := array_append(missing, 'the assessor''s guide'); END IF;
  IF t.category <> 'WRITTEN' AND NOT coalesce(has_list, false) THEN
    missing := array_append(missing, CASE WHEN t.category = 'ORAL' THEN 'the oral checklist' ELSE 'the observation checklist' END);
  END IF;
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'Attach % before submitting.', array_to_string(missing, ' and ') USING ERRCODE = '23514';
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

-- 5. The vault: a private bucket on this server, PDF or Word files up to 25 MB ------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('assessment-vault', 'assessment-vault', false, 26214400, ARRAY['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION public.vault_tool_of(_name text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN split_part(_name, '/', 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN split_part(_name, '/', 1)::uuid END;
$$;
GRANT EXECUTE ON FUNCTION public.vault_tool_of(text) TO authenticated, service_role;

DROP POLICY IF EXISTS "Vault: read papers you may see" ON storage.objects;
CREATE POLICY "Vault: read papers you may see" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'assessment-vault' AND public.can_view_assessment_tool(public.vault_tool_of(name)));
DROP POLICY IF EXISTS "Vault: trainers add papers" ON storage.objects;
CREATE POLICY "Vault: trainers add papers" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'assessment-vault' AND public.can_edit_assessment_tool(public.vault_tool_of(name)));
DROP POLICY IF EXISTS "Vault: trainers remove papers while they can change them" ON storage.objects;
CREATE POLICY "Vault: trainers remove papers while they can change them" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'assessment-vault' AND public.can_edit_assessment_tool(public.vault_tool_of(name)));

COMMIT;
