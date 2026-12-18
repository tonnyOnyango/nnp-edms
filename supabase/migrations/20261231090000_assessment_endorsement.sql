-- Formative assessments, step 4: endorsement, End of Training Session papers
-- and the department formative timetable.
--
-- * A paper that passed validation is endorsed by the HOD, then the IQAO, then
--   the Deputy Principal (Academics) when that stage is on; then it is with
--   the Exam Office. Endorsing works on many papers at once.
-- * Any endorser may send a paper back with a reason: it returns to the
--   trainer and is validated again in full. The validation report records it.
-- * The Exam Officer or administrator can allow End of Training Session papers
--   for a term: the trainer marks one paper per unit and class as such. It
--   counts toward the minimum like any other formative paper.
-- * Each term the Exam Officer or administrator sets the department formative
--   timetable to Off, Optional or Mandatory. The HOD uploads it; when it is
--   mandatory the HOD can't endorse that term's papers without it. Endorsers
--   and the Exam Office see the timetable first, then the papers.
-- * The committee's form starts with every document marked as availed.

BEGIN;

-- 1. Term settings --------------------------------------------------------------------------
ALTER TABLE public.assessment_periods
  ADD COLUMN IF NOT EXISTS timetable_mode text NOT NULL DEFAULT 'OPTIONAL'
    CHECK (timetable_mode IN ('OFF', 'OPTIONAL', 'MANDATORY')),
  ADD COLUMN IF NOT EXISTS eots_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS eots_from date,
  ADD COLUMN IF NOT EXISTS eots_to date;
ALTER TABLE public.assessment_periods DROP CONSTRAINT IF EXISTS assessment_periods_eots_dates;
ALTER TABLE public.assessment_periods ADD CONSTRAINT assessment_periods_eots_dates
  CHECK (eots_from IS NULL OR eots_to IS NULL OR eots_to >= eots_from);

-- 2. Paper states and endorsement ------------------------------------------------------------
ALTER TABLE public.assessment_tools DROP CONSTRAINT IF EXISTS assessment_tools_status_check;
ALTER TABLE public.assessment_tools ADD CONSTRAINT assessment_tools_status_check
  CHECK (status IN ('DRAFT', 'SUBMITTED', 'RETURNED', 'VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED', 'ENDORSED'));
ALTER TABLE public.assessment_tools
  ADD COLUMN IF NOT EXISTS end_of_session boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS hod_endorsed_by uuid,
  ADD COLUMN IF NOT EXISTS hod_endorsed_at timestamptz,
  ADD COLUMN IF NOT EXISTS iqa_endorsed_by uuid,
  ADD COLUMN IF NOT EXISTS iqa_endorsed_at timestamptz,
  ADD COLUMN IF NOT EXISTS dp_endorsed_by uuid,
  ADD COLUMN IF NOT EXISTS dp_endorsed_at timestamptz,
  ADD COLUMN IF NOT EXISTS endorsed_at timestamptz;

-- One End of Training Session paper per unit, class and term.
CREATE UNIQUE INDEX IF NOT EXISTS assessment_tools_one_eots
  ON public.assessment_tools (demo, unit_code, class_code, session_year, session_term) WHERE end_of_session;

-- The trainer may mark a paper as End of Training Session only when the term allows it.
CREATE OR REPLACE FUNCTION public.assessment_tools_eots_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ok boolean;
BEGIN
  IF NEW.end_of_session AND (TG_OP = 'INSERT' OR NOT OLD.end_of_session) THEN
    SELECT p.eots_enabled INTO ok FROM public.assessment_periods p
     WHERE p.demo = NEW.demo AND p.kind = 'FORMATIVE'
       AND p.session_year = NEW.session_year AND p.session_term = NEW.session_term;
    IF NOT coalesce(ok, false) THEN
      RAISE EXCEPTION 'End of Training Session papers are not open for this term.' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM public.assessment_tools t
                WHERE t.end_of_session AND t.id <> NEW.id AND t.demo = NEW.demo AND t.unit_code = NEW.unit_code
                  AND t.class_code = NEW.class_code AND t.session_year = NEW.session_year
                  AND t.session_term = NEW.session_term) THEN
      RAISE EXCEPTION '% class % already has an End of Training Session paper this term.', NEW.unit_code, NEW.class_code
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_eots ON public.assessment_tools;
CREATE TRIGGER guard_eots BEFORE INSERT OR UPDATE OF end_of_session ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_eots_guard();

-- Endorsements change only through the functions below.
CREATE OR REPLACE FUNCTION public.assessment_tools_endorse_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF coalesce(current_setting('nnp.assessment_status', true), '') <> 'on' THEN
    IF TG_OP = 'INSERT' THEN
      NEW.hod_endorsed_by := NULL; NEW.hod_endorsed_at := NULL; NEW.iqa_endorsed_by := NULL; NEW.iqa_endorsed_at := NULL;
      NEW.dp_endorsed_by := NULL; NEW.dp_endorsed_at := NULL; NEW.endorsed_at := NULL;
    ELSE
      NEW.hod_endorsed_by := OLD.hod_endorsed_by; NEW.hod_endorsed_at := OLD.hod_endorsed_at;
      NEW.iqa_endorsed_by := OLD.iqa_endorsed_by; NEW.iqa_endorsed_at := OLD.iqa_endorsed_at;
      NEW.dp_endorsed_by := OLD.dp_endorsed_by; NEW.dp_endorsed_at := OLD.dp_endorsed_at;
      NEW.endorsed_at := OLD.endorsed_at;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_endorse ON public.assessment_tools;
CREATE TRIGGER guard_endorse BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_endorse_guard();

-- What each endorser did, for the record and the validation report.
CREATE TABLE IF NOT EXISTS public.assessment_endorsements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id uuid NOT NULL REFERENCES public.assessment_tools(id) ON DELETE CASCADE,
  review_id uuid REFERENCES public.validation_reviews(id) ON DELETE SET NULL,
  stage text NOT NULL CHECK (stage IN ('HOD', 'IQA', 'DP')),
  action text NOT NULL CHECK (action IN ('ENDORSED', 'RETURNED')),
  reason text,
  acted_by uuid NOT NULL,
  acted_by_name text,
  acted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assessment_endorsements_tool ON public.assessment_endorsements (tool_id);
CREATE INDEX IF NOT EXISTS assessment_endorsements_review ON public.assessment_endorsements (review_id);
ALTER TABLE public.assessment_endorsements ENABLE ROW LEVEL SECURITY;

-- 3. Who sees papers at each stage -----------------------------------------------------------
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
               OR (t.status IN ('HOD_ENDORSED', 'IQA_ENDORSED', 'ENDORSED') AND public.has_role(auth.uid(), 'IQA'::app_role))
               OR (t.status IN ('IQA_ENDORSED', 'ENDORSED') AND public.has_role(auth.uid(), 'DP_ACADEMICS'::app_role))
               OR (t.status = 'ENDORSED' AND public.has_role_name(auth.uid(), 'EXAM_OFFICER'))
             ))
         OR (t.status = 'SUBMITTED' AND t.committee_id IS NOT NULL AND public.is_committee_member(t.committee_id)
             AND EXISTS (SELECT 1 FROM public.validation_sittings s
                          WHERE s.committee_id = t.committee_id AND public.sitting_in_session(s.id)))
         OR (t.status = 'SUBMITTED' AND t.review_mode = 'MINOR_CHECK'
             AND public.committee_role_of(t.committee_id) IN ('CHAIR', 'SECRETARY'))
       )
  );
$$;

-- Validation reports: also whoever may see the paper once the sitting is final.
DROP POLICY IF EXISTS "See reviews" ON public.validation_reviews;
CREATE POLICY "See reviews" ON public.validation_reviews
  FOR SELECT TO authenticated USING (
    (SELECT public.can_see_sitting(sitting_id))
    OR (EXISTS (SELECT 1 FROM public.validation_sittings s WHERE s.id = sitting_id AND s.status = 'FINAL')
        AND (SELECT public.can_view_assessment_tool(tool_id))));
DROP POLICY IF EXISTS "See follow-ups" ON public.validation_followups;
CREATE POLICY "See follow-ups" ON public.validation_followups
  FOR SELECT TO authenticated USING (
    (SELECT public.can_view_assessment_tool(tool_id))
    OR EXISTS (SELECT 1 FROM public.assessment_tools t WHERE t.id = tool_id AND public.is_committee_member(t.committee_id)));
DROP POLICY IF EXISTS "See endorsements" ON public.assessment_endorsements;
CREATE POLICY "See endorsements" ON public.assessment_endorsements
  FOR SELECT TO authenticated USING (
    (SELECT public.can_view_assessment_tool(tool_id))
    OR EXISTS (SELECT 1 FROM public.assessment_tools t WHERE t.id = tool_id AND public.is_committee_member(t.committee_id)));
GRANT SELECT ON public.assessment_endorsements TO authenticated;
GRANT ALL ON public.assessment_endorsements TO service_role;

-- 4. The department formative timetable -----------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assessment_timetables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  demo boolean NOT NULL,
  department text NOT NULL,
  session_year integer NOT NULL,
  session_term text NOT NULL,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  uploaded_by uuid NOT NULL,
  uploaded_by_name text,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assessment_timetables_one UNIQUE (demo, department, session_year, session_term)
);
ALTER TABLE public.assessment_timetables ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.can_see_timetable(_department text, _demo boolean)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL AND _demo = public.demo_caller()
     AND (public.hod_manages(auth.uid(), _department)
          OR public.has_role(auth.uid(), 'SUPER_ADMIN'::app_role)
          OR public.has_role(auth.uid(), 'IQA'::app_role)
          OR public.has_role(auth.uid(), 'DP_ACADEMICS'::app_role)
          OR public.has_role_name(auth.uid(), 'EXAM_OFFICER'));
$$;
REVOKE ALL ON FUNCTION public.can_see_timetable(text, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.can_see_timetable(text, boolean) TO authenticated, service_role;

DROP POLICY IF EXISTS "See timetables" ON public.assessment_timetables;
CREATE POLICY "See timetables" ON public.assessment_timetables
  FOR SELECT TO authenticated USING ((SELECT public.can_see_timetable(department, demo)));
GRANT SELECT ON public.assessment_timetables TO authenticated;
GRANT ALL ON public.assessment_timetables TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('assessment-timetables', 'assessment-timetables', false, 26214400, ARRAY[
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'])
ON CONFLICT (id) DO UPDATE
  SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- HODs upload into their own folder; the file counts once set_assessment_timetable() records it.
DROP POLICY IF EXISTS "Timetables: HODs upload" ON storage.objects;
CREATE POLICY "Timetables: HODs upload" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'assessment-timetables' AND split_part(name, '/', 1) = auth.uid()::text
              AND public.has_role(auth.uid(), 'HOD'::app_role));
DROP POLICY IF EXISTS "Timetables: read" ON storage.objects;
CREATE POLICY "Timetables: read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'assessment-timetables'
         AND (split_part(name, '/', 1) = auth.uid()::text
              OR EXISTS (SELECT 1 FROM public.assessment_timetables x
                          WHERE x.storage_path = name AND public.can_see_timetable(x.department, x.demo))));

CREATE OR REPLACE FUNCTION public.set_assessment_timetable(p_department text, p_year integer, p_term text,
                                                          p_path text, p_file_name text)
RETURNS public.assessment_timetables
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  d boolean := public.demo_caller();
  per public.assessment_periods%ROWTYPE;
  r public.assessment_timetables%ROWTYPE;
BEGIN
  IF NOT public.hod_manages(auth.uid(), p_department) THEN
    RAISE EXCEPTION 'Only the HOD of % uploads its timetable.', p_department USING ERRCODE = '42501';
  END IF;
  SELECT * INTO per FROM public.assessment_periods
   WHERE demo = d AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Formative assessments are not open for that term.' USING ERRCODE = '23514';
  END IF;
  IF per.timetable_mode = 'OFF' THEN
    RAISE EXCEPTION 'Timetables are not collected this term.' USING ERRCODE = '23514';
  END IF;
  IF split_part(p_path, '/', 1) <> auth.uid()::text
     OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'assessment-timetables' AND o.name = p_path) THEN
    RAISE EXCEPTION 'Upload the file first.' USING ERRCODE = '23514';
  END IF;
  INSERT INTO public.assessment_timetables (demo, department, session_year, session_term, storage_path, file_name,
                                            uploaded_by, uploaded_by_name)
  VALUES (d, p_department, p_year, p_term, p_path, coalesce(NULLIF(trim(p_file_name), ''), 'timetable'), auth.uid(),
          (SELECT full_name FROM public.profiles WHERE user_id = auth.uid()))
  ON CONFLICT (demo, department, session_year, session_term) DO UPDATE
    SET storage_path = EXCLUDED.storage_path, file_name = EXCLUDED.file_name, uploaded_by = EXCLUDED.uploaded_by,
        uploaded_by_name = EXCLUDED.uploaded_by_name, uploaded_at = now()
  RETURNING * INTO r;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_TIMETABLE_UPLOADED', auth.uid(), jsonb_build_object('department', p_department,
          'session_year', p_year, 'session_term', p_term, 'file', r.file_name, 'demo', d));
  RETURN r;
END;
$$;
REVOKE ALL ON FUNCTION public.set_assessment_timetable(text, integer, text, text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_assessment_timetable(text, integer, text, text, text) TO authenticated;

-- 5. Endorsing and sending back --------------------------------------------------------------
-- The stage the caller would act at for a paper, or null.
CREATE OR REPLACE FUNCTION public.endorse_stage_for(_t public.assessment_tools)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN _t.demo IS DISTINCT FROM public.demo_caller() THEN NULL
    WHEN _t.status = 'VALIDATED' AND public.hod_manages(auth.uid(), _t.department) THEN 'HOD'
    WHEN _t.status = 'HOD_ENDORSED' AND public.has_role(auth.uid(), 'IQA'::app_role) THEN 'IQA'
    WHEN _t.status = 'IQA_ENDORSED' AND public.has_role(auth.uid(), 'DP_ACADEMICS'::app_role) THEN 'DP'
  END;
$$;
REVOKE ALL ON FUNCTION public.endorse_stage_for(public.assessment_tools) FROM public, anon, authenticated;

-- Why the HOD can't endorse yet: a mandatory timetable is missing.
CREATE OR REPLACE FUNCTION public.timetable_missing(_t public.assessment_tools)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.assessment_periods p
                  WHERE p.demo = _t.demo AND p.kind = 'FORMATIVE' AND p.session_year = _t.session_year
                    AND p.session_term = _t.session_term AND p.timetable_mode = 'MANDATORY')
     AND NOT EXISTS (SELECT 1 FROM public.assessment_timetables x
                      WHERE x.demo = _t.demo AND x.department = _t.department
                        AND x.session_year = _t.session_year AND x.session_term = _t.session_term);
$$;
REVOKE ALL ON FUNCTION public.timetable_missing(public.assessment_tools) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.endorse_assessment_tools(p_tool_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  stage text;
  who text;
  dp_on boolean;
  done integer := 0;
  skipped jsonb := '[]';
BEGIN
  SELECT full_name INTO who FROM public.profiles WHERE user_id = auth.uid();
  SELECT dp_stage_enabled INTO dp_on FROM public.assessment_settings WHERE id = 1;
  PERFORM set_config('nnp.assessment_status', 'on', true);
  FOR t IN SELECT * FROM public.assessment_tools WHERE id = ANY (p_tool_ids) ORDER BY id FOR UPDATE LOOP
    stage := public.endorse_stage_for(t);
    IF stage IS NULL THEN
      skipped := skipped || jsonb_build_object('tool', t.code || t.number || ' ' || t.unit_code, 'reason', 'not waiting for you');
      CONTINUE;
    END IF;
    IF stage = 'HOD' AND public.timetable_missing(t) THEN
      skipped := skipped || jsonb_build_object('tool', t.code || t.number || ' ' || t.unit_code,
                                               'reason', 'upload the department timetable first');
      CONTINUE;
    END IF;
    IF stage = 'HOD' THEN
      UPDATE public.assessment_tools SET status = 'HOD_ENDORSED', hod_endorsed_by = auth.uid(), hod_endorsed_at = now()
       WHERE id = t.id;
    ELSIF stage = 'IQA' THEN
      UPDATE public.assessment_tools SET status = CASE WHEN coalesce(dp_on, true) THEN 'IQA_ENDORSED' ELSE 'ENDORSED' END,
             iqa_endorsed_by = auth.uid(), iqa_endorsed_at = now(),
             endorsed_at = CASE WHEN coalesce(dp_on, true) THEN NULL ELSE now() END
       WHERE id = t.id;
    ELSE
      UPDATE public.assessment_tools SET status = 'ENDORSED', dp_endorsed_by = auth.uid(), dp_endorsed_at = now(),
             endorsed_at = now()
       WHERE id = t.id;
    END IF;
    INSERT INTO public.assessment_endorsements (tool_id, review_id, stage, action, acted_by, acted_by_name)
    VALUES (t.id, t.last_review_id, stage, 'ENDORSED', auth.uid(), who);
    done := done + 1;
  END LOOP;
  PERFORM set_config('nnp.assessment_status', '', true);
  IF done > 0 THEN
    INSERT INTO public.audit_logs (action, performed_by, details)
    VALUES ('ASSESSMENT_TOOLS_ENDORSED', auth.uid(), jsonb_build_object('count', done, 'demo', public.demo_caller()));
  END IF;
  RETURN jsonb_build_object('endorsed', done, 'skipped', skipped);
END;
$$;
REVOKE ALL ON FUNCTION public.endorse_assessment_tools(uuid[]) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.endorse_assessment_tools(uuid[]) TO authenticated;

-- Sending back: the trainer corrects it and the committee validates it again in full.
CREATE OR REPLACE FUNCTION public.return_assessment_tool(p_tool_id uuid, p_reason text)
RETURNS public.assessment_tools
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  stage text;
  who text;
  office text;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Paper not found.' USING ERRCODE = '42501'; END IF;
  stage := public.endorse_stage_for(t);
  IF stage IS NULL THEN
    RAISE EXCEPTION 'This paper is not waiting for you.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(trim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Say why it is sent back.' USING ERRCODE = '23514';
  END IF;
  SELECT full_name INTO who FROM public.profiles WHERE user_id = auth.uid();
  office := CASE stage WHEN 'HOD' THEN 'the HOD' WHEN 'IQA' THEN 'the IQAO' ELSE 'the Deputy Principal' END;
  INSERT INTO public.assessment_endorsements (tool_id, review_id, stage, action, reason, acted_by, acted_by_name)
  VALUES (t.id, t.last_review_id, stage, 'RETURNED', trim(p_reason), auth.uid(), who);

  PERFORM set_config('nnp.assessment_status', 'on', true);
  UPDATE public.assessment_tools SET status = 'RETURNED', review_mode = 'FULL', validated_at = NULL,
         hod_endorsed_by = NULL, hod_endorsed_at = NULL, iqa_endorsed_by = NULL, iqa_endorsed_at = NULL,
         dp_endorsed_by = NULL, dp_endorsed_at = NULL, endorsed_at = NULL
   WHERE id = t.id RETURNING * INTO t;
  PERFORM set_config('nnp.assessment_status', '', true);

  PERFORM public.notify_assessment(t.trainer_id, format('%s%s sent back by %s', t.code, t.number, office),
    format('%s. Correct it and submit it again; the committee validates it again.', trim(p_reason)), '/assessments/mine');
  INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
  VALUES (t.demo, t.trainer_id, 'RETURNED', jsonb_build_object(
    'review_id', t.last_review_id, 'tool', t.code || t.number, 'unit_code', t.unit_code, 'unit_name', t.unit_name,
    'class_code', t.class_code, 'decision', 'SIGNIFICANT', 'comments', jsonb_build_array(trim(p_reason)),
    'actions', '[]'::jsonb, 'held_on', (now() AT TIME ZONE 'Africa/Nairobi')::date, 'returned_by', office));
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_TOOL_SENT_BACK', auth.uid(), jsonb_build_object('tool_id', t.id, 'tool', t.code || t.number,
          'unit_code', t.unit_code, 'stage', stage, 'reason', trim(p_reason), 'demo', t.demo));
  RETURN t;
END;
$$;
REVOKE ALL ON FUNCTION public.return_assessment_tool(uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.return_assessment_tool(uuid, text) TO authenticated;

-- 6. Telling the next office -----------------------------------------------------------------
-- One unread reminder per person: no flood when many papers move at once.
CREATE OR REPLACE FUNCTION public.notify_once(_user_id uuid, _title text, _message text, _path text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.notifications (user_id, kind, title, message, note)
  SELECT _user_id, 'ASSESSMENT', _title, _message, _path
   WHERE NOT EXISTS (SELECT 1 FROM public.notifications n
                      WHERE n.user_id = _user_id AND n.kind = 'ASSESSMENT' AND n.title = _title AND n.read_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public.notify_once(uuid, text, text, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assessment_tools_next_office()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r record;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  IF NEW.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED') THEN
    FOR r IN SELECT DISTINCT ur.user_id FROM public.user_roles ur
              WHERE coalesce(public.is_demo_user(ur.user_id), false) = NEW.demo
                AND CASE NEW.status
                      WHEN 'VALIDATED' THEN ur.role = 'HOD'::app_role AND public.hod_manages(ur.user_id, NEW.department)
                      WHEN 'HOD_ENDORSED' THEN ur.role = 'IQA'::app_role
                      ELSE ur.role = 'DP_ACADEMICS'::app_role END LOOP
      PERFORM public.notify_once(r.user_id, 'Assessment papers to endorse',
        'Formative assessment papers are waiting for your endorsement.', '/assessments/endorse');
    END LOOP;
  ELSIF NEW.status = 'ENDORSED' THEN
    PERFORM public.notify_assessment(NEW.trainer_id, format('%s%s endorsed', NEW.code, NEW.number),
      format('%s · class %s is endorsed and with the Exam Office.', NEW.unit_code, NEW.class_code), '/assessments/mine');
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS next_office ON public.assessment_tools;
CREATE TRIGGER next_office AFTER UPDATE OF status ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_next_office();

-- 7. What the endorsement and Exam Office screens read ---------------------------------------
-- For a term: each department the caller may see, its timetable first, then
-- the papers past validation that the caller may see (stage for each).
CREATE OR REPLACE FUNCTION public.endorsement_overview(p_year integer, p_term text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH per AS (
    SELECT * FROM public.assessment_periods
     WHERE demo = public.demo_caller() AND kind = 'FORMATIVE' AND session_year = p_year AND session_term = p_term
  ), papers AS (
    SELECT t.*, public.endorse_stage_for(t) AS my_stage,
           (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id) AS trainer
      FROM public.assessment_tools t
     WHERE t.demo = public.demo_caller() AND t.session_year = p_year AND t.session_term = p_term
       AND t.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED', 'ENDORSED')
       AND public.can_view_assessment_tool(t.id)
  ), depts AS (
    SELECT DISTINCT d FROM (
      SELECT department AS d FROM papers
      UNION SELECT unnest(public.hod_departments_of(auth.uid()))
      UNION SELECT x.department FROM public.assessment_timetables x
             WHERE x.demo = public.demo_caller() AND x.session_year = p_year AND x.session_term = p_term
               AND public.can_see_timetable(x.department, x.demo)) s
     WHERE d IS NOT NULL AND public.can_see_timetable(d, public.demo_caller())
  )
  SELECT jsonb_build_object(
    'period', (SELECT jsonb_build_object('id', id, 'timetable_mode', timetable_mode, 'eots_enabled', eots_enabled,
                                         'eots_from', eots_from, 'eots_to', eots_to, 'status', status) FROM per),
    'dp_stage', (SELECT dp_stage_enabled FROM public.assessment_settings WHERE id = 1),
    'departments', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'department', d,
      'i_head', public.hod_manages(auth.uid(), d),
      'timetable', (SELECT jsonb_build_object('storage_path', x.storage_path, 'file_name', x.file_name,
                                              'uploaded_at', x.uploaded_at, 'uploaded_by', x.uploaded_by_name)
                      FROM public.assessment_timetables x
                     WHERE x.demo = public.demo_caller() AND x.department = d
                       AND x.session_year = p_year AND x.session_term = p_term),
      'papers', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'id', p.id, 'label', p.code || p.number, 'category', p.category, 'end_of_session', p.end_of_session,
          'unit_code', p.unit_code, 'unit_name', p.unit_name, 'class_code', p.class_code, 'level', p.level,
          'candidates', p.candidates, 'special_printing', p.special_printing, 'printing_notes', p.printing_notes,
          'trainer', p.trainer, 'status', p.status, 'my_stage', p.my_stage, 'last_review_id', p.last_review_id,
          'validated_at', p.validated_at,
          'files', (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                              'file_name', f.file_name, 'pages', f.pages, 'copies', f.copies) ORDER BY f.kind)
                      FROM public.assessment_tool_files f WHERE f.tool_id = p.id))
          ORDER BY p.trainer, p.unit_code, p.class_code, p.code, p.number)
        FROM papers p WHERE p.department = d), '[]'::jsonb))
      ORDER BY d) FROM depts), '[]'::jsonb));
$$;
REVOKE ALL ON FUNCTION public.endorsement_overview(integer, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.endorsement_overview(integer, text) TO authenticated;

-- 8. Less for the committee to fill in: every document starts as availed -----------------------
CREATE OR REPLACE FUNCTION public.show_sitting_paper(p_sitting_id uuid, p_tool_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  t public.assessment_tools%ROWTYPE;
BEGIN
  s := public.sitting_recorder(p_sitting_id, 'OPEN');
  IF NOT public.sitting_in_session(s.id) THEN
    RAISE EXCEPTION 'Papers open once the whole committee is marked present.' USING ERRCODE = '23514';
  END IF;
  IF p_tool_id IS NOT NULL THEN
    SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id;
    IF NOT FOUND OR t.committee_id <> s.committee_id OR t.status <> 'SUBMITTED' OR t.review_mode <> 'FULL' THEN
      RAISE EXCEPTION 'That paper is not waiting for this committee.' USING ERRCODE = '23514';
    END IF;
    INSERT INTO public.validation_reviews (sitting_id, tool_id, documents, updated_by)
    VALUES (s.id, t.id, '{"tools": true, "standard": true, "weighting": true, "requirements": true, "checklist": true}', auth.uid())
    ON CONFLICT (sitting_id, tool_id) DO NOTHING;
  END IF;
  UPDATE public.validation_sittings SET current_tool_id = p_tool_id WHERE id = s.id;
END;
$$;

COMMIT;
