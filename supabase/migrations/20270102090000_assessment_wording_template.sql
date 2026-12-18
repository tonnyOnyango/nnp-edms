-- Wording of the approval steps, and the validation report template, set by
-- the administrator (Assessments > settings) instead of fixed in the code.
--
-- * wording: for each stage after validation (HOD, IQA, DP) the office's name,
--   the action and its past tense. Default, after the CDACC guide and TVETS 04:
--   the HOD recommends, the IQAO (internal verifier) verifies, the Deputy
--   Principal approves. Empty means the default.
-- * validation_template: the report's title and section headings, documents,
--   checklist parts and items, quality principles and quick comments. Empty
--   means the built-in CDACC template. Each review keeps a copy of the
--   template it was filled in with, so later edits never change old reports.

BEGIN;

ALTER TABLE public.assessment_settings
  ADD COLUMN IF NOT EXISTS wording jsonb,
  ADD COLUMN IF NOT EXISTS validation_template jsonb;
ALTER TABLE public.assessment_settings DROP CONSTRAINT IF EXISTS assessment_settings_wording_object;
ALTER TABLE public.assessment_settings ADD CONSTRAINT assessment_settings_wording_object
  CHECK (wording IS NULL OR jsonb_typeof(wording) = 'object');
ALTER TABLE public.assessment_settings DROP CONSTRAINT IF EXISTS assessment_settings_template_object;
ALTER TABLE public.assessment_settings ADD CONSTRAINT assessment_settings_template_object
  CHECK (validation_template IS NULL OR (jsonb_typeof(validation_template) = 'object'
         AND jsonb_typeof(validation_template->'parts') = 'array'
         AND jsonb_typeof(validation_template->'documents') = 'array'
         AND jsonb_typeof(validation_template->'dimensions') = 'array'));

ALTER TABLE public.validation_reviews ADD COLUMN IF NOT EXISTS template jsonb;

-- A word for a stage: office, verb or done.
CREATE OR REPLACE FUNCTION public.assessment_word(_stage text, _field text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(
    NULLIF(trim((SELECT wording->_stage->>_field FROM public.assessment_settings WHERE id = 1)), ''),
    CASE _stage || '.' || _field
      WHEN 'HOD.office' THEN 'HOD' WHEN 'HOD.verb' THEN 'Recommend' WHEN 'HOD.done' THEN 'Recommended'
      WHEN 'IQA.office' THEN 'IQAO' WHEN 'IQA.verb' THEN 'Verify' WHEN 'IQA.done' THEN 'Verified'
      WHEN 'DP.office' THEN 'Deputy Principal' WHEN 'DP.verb' THEN 'Approve' WHEN 'DP.done' THEN 'Approved'
    END);
$$;
GRANT EXECUTE ON FUNCTION public.assessment_word(text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.finalise_sitting(_sitting_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s public.validation_sittings%ROWTYPE;
  r record;
  passed jsonb;
BEGIN
  SELECT * INTO s FROM public.validation_sittings WHERE id = _sitting_id FOR UPDATE;
  PERFORM set_config('nnp.assessment_status', 'on', true);
  FOR r IN SELECT v.*, t.trainer_id, t.code, t.number, t.unit_code, t.unit_name, t.class_code, t.demo AS tdemo
             FROM public.validation_reviews v JOIN public.assessment_tools t ON t.id = v.tool_id
            WHERE v.sitting_id = s.id LOOP
    IF r.decision = 'NO_CHANGE' THEN
      UPDATE public.assessment_tools SET status = 'VALIDATED', validated_at = now(), last_review_id = r.id,
             review_mode = 'FULL' WHERE id = r.tool_id;
    ELSE
      UPDATE public.assessment_tools SET status = 'RETURNED', last_review_id = r.id,
             review_mode = CASE WHEN r.decision = 'MINOR' THEN 'MINOR_CHECK' ELSE 'FULL' END WHERE id = r.tool_id;
      PERFORM public.notify_assessment(r.trainer_id,
        format('%s%s returned by the validation committee', r.code, r.number),
        format('%s change. Correct it by %s and submit it again.',
               CASE r.decision WHEN 'MINOR' THEN 'Minor' ELSE 'Significant' END, to_char(r.due_on, 'DD Mon YYYY')),
        '/assessments/mine');
      INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
      VALUES (r.tdemo, r.trainer_id, 'RETURNED', jsonb_build_object(
        'review_id', r.id, 'tool', r.code || r.number, 'unit_code', r.unit_code, 'unit_name', r.unit_name,
        'class_code', r.class_code, 'decision', r.decision, 'due_on', r.due_on, 'comments', r.comments,
        'actions', r.actions, 'held_on', s.held_on));
    END IF;
  END LOOP;
  -- One summary per trainer of the papers that passed.
  FOR r IN SELECT t.trainer_id, t.demo AS tdemo,
                  jsonb_agg(jsonb_build_object('review_id', v.id, 'tool', t.code || t.number, 'unit_code', t.unit_code,
                                               'unit_name', t.unit_name, 'class_code', t.class_code)) AS papers
             FROM public.validation_reviews v JOIN public.assessment_tools t ON t.id = v.tool_id
            WHERE v.sitting_id = s.id AND v.decision = 'NO_CHANGE'
            GROUP BY t.trainer_id, t.demo LOOP
    PERFORM public.notify_assessment(r.trainer_id, 'Papers passed validation',
      format('%s paper%s passed validation and went to the %s.',
             jsonb_array_length(r.papers), CASE WHEN jsonb_array_length(r.papers) > 1 THEN 's' ELSE '' END,
             public.assessment_word('HOD', 'office')),
      '/assessments/mine');
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (r.tdemo, r.trainer_id, 'PASSED', jsonb_build_object('papers', r.papers, 'held_on', s.held_on));
  END LOOP;
  PERFORM set_config('nnp.assessment_status', '', true);
  UPDATE public.validation_sittings SET status = 'FINAL', finalised_at = now() WHERE id = s.id;
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('VALIDATION_SITTING_FINAL', auth.uid(), jsonb_build_object('sitting_id', s.id, 'demo', s.demo,
          'decisions', (SELECT jsonb_object_agg(t.code || t.number || ' ' || t.unit_code, v.decision)
                          FROM public.validation_reviews v JOIN public.assessment_tools t ON t.id = v.tool_id
                         WHERE v.sitting_id = s.id)));
END;
$function$;

CREATE OR REPLACE FUNCTION public.check_minor_corrections(p_tool_id uuid, p_outcome text, p_note text)
 RETURNS assessment_tools
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  t public.assessment_tools%ROWTYPE;
  v public.validation_reviews%ROWTYPE;
  who text;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id FOR UPDATE;
  IF NOT FOUND OR coalesce(public.committee_role_of(t.committee_id), '') NOT IN ('CHAIR', 'SECRETARY') THEN
    RAISE EXCEPTION 'Only the Chair or Secretary can check corrections.' USING ERRCODE = '42501';
  END IF;
  IF t.trainer_id = auth.uid() THEN
    RAISE EXCEPTION 'This is your own paper. The other recorder (Chair or Secretary) checks it.' USING ERRCODE = '42501';
  END IF;
  IF t.status <> 'SUBMITTED' OR t.review_mode <> 'MINOR_CHECK' THEN
    RAISE EXCEPTION 'This paper is not waiting for a check of minor corrections.' USING ERRCODE = '23514';
  END IF;
  IF p_outcome NOT IN ('PASSED', 'RETURNED', 'FULL') THEN
    RAISE EXCEPTION 'Choose an outcome.' USING ERRCODE = '23514';
  END IF;
  IF p_outcome <> 'PASSED' AND coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Say what still needs correcting.' USING ERRCODE = '23514';
  END IF;
  SELECT full_name INTO who FROM public.profiles WHERE user_id = auth.uid();
  SELECT * INTO v FROM public.validation_reviews WHERE id = t.last_review_id;
  INSERT INTO public.validation_followups (tool_id, review_id, outcome, note, checked_by, checked_by_name)
  VALUES (t.id, t.last_review_id, p_outcome, NULLIF(trim(p_note), ''), auth.uid(), who);

  PERFORM set_config('nnp.assessment_status', 'on', true);
  IF p_outcome = 'PASSED' THEN
    UPDATE public.assessment_tools SET status = 'VALIDATED', validated_at = now(), review_mode = 'FULL'
     WHERE id = t.id RETURNING * INTO t;
    PERFORM public.notify_assessment(t.trainer_id, 'Papers passed validation',
      format('%s%s: corrections accepted. It went to the %s.', t.code, t.number, public.assessment_word('HOD', 'office')), '/assessments/mine');
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (t.demo, t.trainer_id, 'PASSED', jsonb_build_object('papers', jsonb_build_array(jsonb_build_object(
      'review_id', t.last_review_id, 'tool', t.code || t.number, 'unit_code', t.unit_code,
      'unit_name', t.unit_name, 'class_code', t.class_code)), 'held_on', (now() AT TIME ZONE 'Africa/Nairobi')::date,
      'corrections', true));
  ELSIF p_outcome = 'RETURNED' THEN
    UPDATE public.assessment_tools SET status = 'RETURNED' WHERE id = t.id RETURNING * INTO t;
    PERFORM public.notify_assessment(t.trainer_id, format('%s%s returned again', t.code, t.number),
      trim(p_note), '/assessments/mine');
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (t.demo, t.trainer_id, 'RETURNED', jsonb_build_object(
      'review_id', t.last_review_id, 'tool', t.code || t.number, 'unit_code', t.unit_code, 'unit_name', t.unit_name,
      'class_code', t.class_code, 'decision', 'MINOR', 'due_on', v.due_on, 'comments', jsonb_build_array(trim(p_note)),
      'actions', v.actions, 'held_on', (now() AT TIME ZONE 'Africa/Nairobi')::date, 'again', true));
  ELSE
    -- Needs the full committee after all: waits for the next sitting.
    UPDATE public.assessment_tools SET review_mode = 'FULL' WHERE id = t.id RETURNING * INTO t;
  END IF;
  PERFORM set_config('nnp.assessment_status', '', true);
  INSERT INTO public.audit_logs (action, performed_by, details)
  VALUES ('ASSESSMENT_MINOR_CHECK', auth.uid(), jsonb_build_object('tool_id', t.id, 'tool', t.code || t.number,
          'outcome', p_outcome, 'demo', t.demo));
  RETURN t;
END;
$function$;

CREATE OR REPLACE FUNCTION public.return_assessment_tool(p_tool_id uuid, p_reason text)
 RETURNS assessment_tools
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  office := 'the ' || public.assessment_word(stage, 'office');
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
$function$;

CREATE OR REPLACE FUNCTION public.assessment_tools_next_office()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      PERFORM public.notify_once(r.user_id, 'Assessment papers waiting for you',
        format('Formative assessment papers are waiting for you to %s them.',
               lower(public.assessment_word(CASE NEW.status WHEN 'VALIDATED' THEN 'HOD' WHEN 'HOD_ENDORSED' THEN 'IQA' ELSE 'DP' END, 'verb'))),
        '/assessments/endorse');
    END LOOP;
  ELSIF NEW.status = 'ENDORSED' THEN
    PERFORM public.notify_assessment(NEW.trainer_id,
      format('%s%s %s', NEW.code, NEW.number, lower(public.assessment_word(CASE WHEN NEW.dp_endorsed_at IS NULL THEN 'IQA' ELSE 'DP' END, 'done'))),
      format('%s · class %s is %s and with the Exam Office.', NEW.unit_code, NEW.class_code,
             lower(public.assessment_word(CASE WHEN NEW.dp_endorsed_at IS NULL THEN 'IQA' ELSE 'DP' END, 'done'))), '/assessments/mine');
  END IF;
  RETURN NEW;
END;
$function$;

-- The review keeps the template it is filled in with; every document starts as availed.
CREATE OR REPLACE FUNCTION public.show_sitting_paper(p_sitting_id uuid, p_tool_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s public.validation_sittings%ROWTYPE;
  t public.assessment_tools%ROWTYPE;
  tpl jsonb;
  docs jsonb;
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
    SELECT validation_template INTO tpl FROM public.assessment_settings WHERE id = 1;
    docs := CASE WHEN tpl IS NULL
                 THEN '{"tools": true, "standard": true, "weighting": true, "requirements": true, "checklist": true}'::jsonb
                 ELSE coalesce((SELECT jsonb_object_agg(d->>'key', true) FROM jsonb_array_elements(tpl->'documents') d), '{}'::jsonb) END;
    INSERT INTO public.validation_reviews (sitting_id, tool_id, documents, template, updated_by)
    VALUES (s.id, t.id, docs, tpl, auth.uid())
    ON CONFLICT (sitting_id, tool_id) DO NOTHING;
  END IF;
  UPDATE public.validation_sittings SET current_tool_id = p_tool_id WHERE id = s.id;
END;
$$;

COMMIT;
