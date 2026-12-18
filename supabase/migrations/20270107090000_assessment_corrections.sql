-- Corrections: a returned formative paper and its way back.
--
-- * Each time a paper is returned (by the validation committee, by the Chair or
--   Secretary after a minor check, or sent back by the HOD, IQAO or DP) a
--   correction round opens, listing what to correct. The trainer ticks each
--   item as done (a short note is optional) before submitting again.
-- * The paper carries its round number ("Correction 1", "Correction 2"...)
--   everywhere it is listed, and each round keeps its outcome, for history and
--   reports.
-- * At the next sitting a corrected paper keeps the earlier answers: only the
--   items answered No or Not met are reopened and highlighted, for the committee
--   to check again (it may reopen any other). A paper sent back by the HOD, IQAO
--   or DP is still validated again in full.

BEGIN;

ALTER TABLE public.assessment_tools ADD COLUMN IF NOT EXISTS correction_round integer NOT NULL DEFAULT 0;
ALTER TABLE public.validation_reviews
  ADD COLUMN IF NOT EXISTS previous_review_id uuid REFERENCES public.validation_reviews(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS flagged jsonb;

CREATE TABLE IF NOT EXISTS public.assessment_corrections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tool_id uuid NOT NULL REFERENCES public.assessment_tools(id) ON DELETE CASCADE,
  demo boolean NOT NULL DEFAULT false,
  round integer NOT NULL,
  source text NOT NULL CHECK (source IN ('MINOR', 'SIGNIFICANT', 'MINOR_AGAIN', 'SENT_BACK')),
  review_id uuid REFERENCES public.validation_reviews(id) ON DELETE SET NULL,
  returned_by text,
  reason text,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  returned_at timestamptz NOT NULL DEFAULT now(),
  resubmitted_at timestamptz,
  outcome text CHECK (outcome IN ('PASSED', 'RETURNED')),
  checked_at timestamptz,
  UNIQUE (tool_id, round)
);
CREATE INDEX IF NOT EXISTS assessment_corrections_tool ON public.assessment_corrections (tool_id);
ALTER TABLE public.assessment_corrections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "See corrections of papers you can see" ON public.assessment_corrections;
CREATE POLICY "See corrections of papers you can see" ON public.assessment_corrections FOR SELECT TO authenticated
  USING ((SELECT public.can_view_assessment_tool(tool_id)));
GRANT SELECT ON public.assessment_corrections TO authenticated;

-- The round in progress: returned and not yet checked again.
CREATE OR REPLACE FUNCTION public.open_correction(_tool_id uuid)
RETURNS public.assessment_corrections LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT * FROM public.assessment_corrections WHERE tool_id = _tool_id AND outcome IS NULL ORDER BY round DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.open_correction(uuid) FROM public, anon, authenticated;

-- Before: the round number is the server's; submitting corrections needs every item ticked.
CREATE OR REPLACE FUNCTION public.assessment_tools_corrections_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  c public.assessment_corrections%ROWTYPE;
BEGIN
  IF TG_OP = 'INSERT' THEN NEW.correction_round := 0; RETURN NEW; END IF;
  NEW.correction_round := OLD.correction_round;
  IF OLD.status = 'RETURNED' AND NEW.status = 'SUBMITTED' THEN
    c := public.open_correction(NEW.id);
    IF c.id IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(c.items) i WHERE NOT coalesce((i->>'done')::boolean, false)) THEN
        RAISE EXCEPTION 'Tick each correction as done before submitting.' USING ERRCODE = '23514';
      END IF;
      NEW.correction_round := c.round;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_zz_corrections ON public.assessment_tools;
CREATE TRIGGER guard_zz_corrections BEFORE INSERT OR UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_corrections_guard();

-- After: open a round on each return, note the resubmission, record the outcome.
CREATE OR REPLACE FUNCTION public.assessment_tools_corrections_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  c public.assessment_corrections%ROWTYPE;
  v public.validation_reviews%ROWTYPE;
  e public.assessment_endorsements%ROWTYPE;
  f public.validation_followups%ROWTYPE;
  src text;
  why text;
  office text;
  todo jsonb;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  c := public.open_correction(NEW.id);

  IF NEW.status = 'RETURNED' THEN
    IF c.id IS NOT NULL THEN
      UPDATE public.assessment_corrections SET outcome = 'RETURNED', checked_at = now() WHERE id = c.id;
    END IF;
    SELECT * INTO e FROM public.assessment_endorsements
     WHERE tool_id = NEW.id AND action = 'RETURNED' AND acted_at >= now() ORDER BY acted_at DESC LIMIT 1;
    SELECT * INTO v FROM public.validation_reviews WHERE id = NEW.last_review_id;
    IF e.id IS NOT NULL THEN
      src := 'SENT_BACK'; why := e.reason; office := public.assessment_word(e.stage, 'office');
      todo := jsonb_build_array(jsonb_build_object('action', e.reason, 'done', false));
    ELSIF OLD.status = 'SUBMITTED' AND OLD.review_mode = 'MINOR_CHECK' THEN
      SELECT * INTO f FROM public.validation_followups WHERE tool_id = NEW.id ORDER BY checked_at DESC LIMIT 1;
      src := 'MINOR_AGAIN'; why := f.note;
      todo := coalesce((SELECT jsonb_agg(jsonb_build_object('action', a, 'done', false))
                          FROM jsonb_array_elements_text(coalesce(v.actions, '[]'::jsonb)) a), '[]'::jsonb);
      IF coalesce(trim(f.note), '') <> '' THEN
        todo := todo || jsonb_build_array(jsonb_build_object('action', trim(f.note), 'done', false));
      END IF;
    ELSE
      src := CASE WHEN v.decision = 'MINOR' THEN 'MINOR' ELSE 'SIGNIFICANT' END;
      todo := coalesce((SELECT jsonb_agg(jsonb_build_object('action', a, 'done', false))
                          FROM jsonb_array_elements_text(coalesce(v.actions, '[]'::jsonb)) a), '[]'::jsonb);
    END IF;
    INSERT INTO public.assessment_corrections (tool_id, demo, round, source, review_id, returned_by, reason, items)
    VALUES (NEW.id, NEW.demo,
            coalesce((SELECT max(round) FROM public.assessment_corrections WHERE tool_id = NEW.id), 0) + 1,
            src, NEW.last_review_id, office, why, todo);
  ELSIF OLD.status = 'RETURNED' AND NEW.status = 'SUBMITTED' AND c.id IS NOT NULL THEN
    UPDATE public.assessment_corrections SET resubmitted_at = now() WHERE id = c.id;
  ELSIF NEW.status = 'VALIDATED' AND c.id IS NOT NULL AND c.resubmitted_at IS NOT NULL THEN
    UPDATE public.assessment_corrections SET outcome = 'PASSED', checked_at = now() WHERE id = c.id;
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS zz_corrections_log ON public.assessment_tools;
CREATE TRIGGER zz_corrections_log AFTER UPDATE ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_corrections_log();

-- The trainer ticks each correction as done, with an optional short note.
CREATE OR REPLACE FUNCTION public.tick_corrections(p_tool_id uuid, p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  t public.assessment_tools%ROWTYPE;
  c public.assessment_corrections%ROWTYPE;
  merged jsonb;
BEGIN
  SELECT * INTO t FROM public.assessment_tools WHERE id = p_tool_id;
  IF NOT FOUND OR t.trainer_id <> auth.uid() THEN
    RAISE EXCEPTION 'Assessment not found.' USING ERRCODE = '42501';
  END IF;
  IF t.status <> 'RETURNED' THEN
    RAISE EXCEPTION 'Only a returned paper has corrections to tick.' USING ERRCODE = '23514';
  END IF;
  c := public.open_correction(t.id);
  IF c.id IS NULL THEN RETURN '[]'::jsonb; END IF;
  IF jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'Send the list of corrections.' USING ERRCODE = '22023';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'action', i.item->>'action',
           'done', coalesce((p_items->((i.n - 1)::int)->>'done')::boolean, false),
           'note', NULLIF(left(trim(coalesce(p_items->((i.n - 1)::int)->>'note', '')), 300), ''))
           ORDER BY i.n), '[]'::jsonb)
    INTO merged
    FROM jsonb_array_elements(c.items) WITH ORDINALITY AS i(item, n);
  UPDATE public.assessment_corrections SET items = merged WHERE id = c.id;
  RETURN merged;
END;
$$;
REVOKE ALL ON FUNCTION public.tick_corrections(uuid, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.tick_corrections(uuid, jsonb) TO authenticated;

-- A paper's latest correction round with the review it answers, for the screens.
CREATE OR REPLACE FUNCTION public.correction_json(_tool_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('round', c.round, 'source', c.source, 'returned_by', c.returned_by, 'reason', c.reason,
           'items', c.items, 'returned_at', c.returned_at, 'resubmitted_at', c.resubmitted_at, 'outcome', c.outcome,
           'review', (SELECT jsonb_build_object('id', v.id, 'decision', v.decision, 'comments', v.comments,
                               'actions', v.actions, 'due_on', v.due_on,
                               'held_on', (SELECT held_on FROM public.validation_sittings WHERE id = v.sitting_id))
                        FROM public.validation_reviews v WHERE v.id = c.review_id))
    FROM public.assessment_corrections c WHERE c.tool_id = _tool_id ORDER BY c.round DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.correction_json(uuid) FROM public, anon, authenticated;


-- A corrected paper keeps the earlier answers at the sitting; the No / Not met ones are reopened.
CREATE OR REPLACE FUNCTION public.show_sitting_paper(p_sitting_id uuid, p_tool_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s public.validation_sittings%ROWTYPE;
  t public.assessment_tools%ROWTYPE;
  tpl jsonb;
  c public.assessment_corrections%ROWTYPE;
  prev public.validation_reviews%ROWTYPE;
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
    -- A corrected paper keeps the earlier answers; those answered No / Not met are reopened (flagged).
    c := public.open_correction(t.id);
    IF c.id IS NOT NULL AND c.source IN ('MINOR', 'SIGNIFICANT', 'MINOR_AGAIN') THEN
      SELECT * INTO prev FROM public.validation_reviews WHERE id = c.review_id;
    END IF;
    IF prev.id IS NOT NULL THEN
      INSERT INTO public.validation_reviews (sitting_id, tool_id, documents, checklist, dimensions, template, updated_by,
                                             previous_review_id, flagged)
      VALUES (s.id, t.id,
              (SELECT coalesce(jsonb_object_agg(key, value), '{}') FROM jsonb_each(coalesce(prev.documents, '{}')) WHERE value <> 'false'::jsonb),
              (SELECT coalesce(jsonb_object_agg(key, value), '{}') FROM jsonb_each(coalesce(prev.checklist, '{}')) WHERE value <> 'false'::jsonb),
              (SELECT coalesce(jsonb_object_agg(key, value), '{}') FROM jsonb_each(coalesce(prev.dimensions, '{}')) WHERE value <> 'false'::jsonb),
              coalesce(prev.template, tpl), auth.uid(), prev.id,
              jsonb_build_object(
                'documents', (SELECT coalesce(jsonb_agg(key), '[]') FROM jsonb_each(coalesce(prev.documents, '{}')) WHERE value = 'false'::jsonb),
                'checklist', (SELECT coalesce(jsonb_agg(key), '[]') FROM jsonb_each(coalesce(prev.checklist, '{}')) WHERE value = 'false'::jsonb),
                'dimensions', (SELECT coalesce(jsonb_agg(key), '[]') FROM jsonb_each(coalesce(prev.dimensions, '{}')) WHERE value = 'false'::jsonb)))
      ON CONFLICT (sitting_id, tool_id) DO NOTHING;
    ELSE
      INSERT INTO public.validation_reviews (sitting_id, tool_id, documents, template, updated_by)
      VALUES (s.id, t.id, '{}'::jsonb, tpl, auth.uid())
      ON CONFLICT (sitting_id, tool_id) DO NOTHING;
    END IF;
  END IF;
  UPDATE public.validation_sittings SET current_tool_id = p_tool_id WHERE id = s.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sitting_view(p_sitting_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s public.validation_sittings%ROWTYPE;
  live boolean;
BEGIN
  SELECT * INTO s FROM public.validation_sittings WHERE id = p_sitting_id;
  IF NOT FOUND OR NOT public.can_see_sitting(s.id) THEN
    RAISE EXCEPTION 'Sitting not found.' USING ERRCODE = '42501';
  END IF;
  live := public.sitting_in_session(s.id);
  RETURN jsonb_build_object(
    'id', s.id, 'status', s.status, 'held_on', s.held_on, 'venue', s.venue, 'in_session', live,
    'current_tool_id', s.current_tool_id, 'committee_id', s.committee_id,
    'committee', (SELECT name FROM public.validation_committees WHERE id = s.committee_id),
    'department', s.department,
    'my_role', public.committee_role_of(s.committee_id),
    'members', (SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role, 'full_name', m.full_name,
                  'present', m.present, 'confirmed_at', m.confirmed_at, 'me', m.user_id = auth.uid())
                  ORDER BY CASE m.role WHEN 'CHAIR' THEN 0 WHEN 'SECRETARY' THEN 1 ELSE 2 END, m.full_name)
                FROM public.validation_sitting_members m WHERE m.sitting_id = s.id),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id', t.id, 'label', t.code || t.number, 'correction_round', t.correction_round,
                'correction', CASE WHEN t.correction_round > 0 THEN public.correction_json(t.id) END, 'category', t.category, 'unit_code', t.unit_code,
                'unit_name', t.unit_name, 'class_code', t.class_code, 'level', t.level, 'unit_type', t.unit_type,
                'candidates', t.candidates, 'covers', t.covers, 'mine', t.trainer_id = auth.uid(),
                'trainer', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id),
                'files', CASE WHEN live THEN (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                                    'file_name', f.file_name, 'pages', f.pages) ORDER BY f.kind)
                                FROM public.assessment_tool_files f WHERE f.tool_id = t.id) END,
                'review', (SELECT to_jsonb(v) FROM public.validation_reviews v WHERE v.sitting_id = s.id AND v.tool_id = t.id))
              ORDER BY t.submitted_at)
              FROM public.assessment_tools t
             WHERE (s.status = 'OPEN' AND t.committee_id = s.committee_id AND t.status = 'SUBMITTED' AND t.review_mode = 'FULL')
                OR EXISTS (SELECT 1 FROM public.validation_reviews v WHERE v.sitting_id = s.id AND v.tool_id = t.id)), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.minor_checks(p_committee_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', t.id, 'label', t.code || t.number, 'correction_round', t.correction_round,
    'correction', public.correction_json(t.id), 'unit_code', t.unit_code, 'unit_name', t.unit_name,
    'class_code', t.class_code, 'mine', t.trainer_id = auth.uid(), 'submitted_at', t.submitted_at,
    'trainer', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id),
    'review', (SELECT jsonb_build_object('id', v.id, 'comments', v.comments, 'actions', v.actions, 'due_on', v.due_on,
                       'marked_copy_path', v.marked_copy_path, 'marked_copy_name', v.marked_copy_name)
                 FROM public.validation_reviews v WHERE v.id = t.last_review_id),
    'files', (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                       'file_name', f.file_name, 'pages', f.pages) ORDER BY f.kind)
                FROM public.assessment_tool_files f WHERE f.tool_id = t.id))
    ORDER BY t.submitted_at), '[]'::jsonb)
  FROM public.assessment_tools t
  WHERE t.committee_id = p_committee_id AND t.status = 'SUBMITTED' AND t.review_mode = 'MINOR_CHECK'
    AND public.committee_role_of(p_committee_id) IN ('CHAIR', 'SECRETARY');
$function$;

CREATE OR REPLACE FUNCTION public.my_committees()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id, 'name', c.name, 'department', c.department, 'sections', to_jsonb(c.sections),
    'my_role', me.role, 'not_ready', public.committee_not_ready_reason(c.id),
    'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
                            'full_name', p.full_name, 'section', p.section)
                          ORDER BY CASE m.role WHEN 'CHAIR' THEN 0 WHEN 'SECRETARY' THEN 1 ELSE 2 END, p.full_name)
                         FROM public.validation_committee_members m JOIN public.profiles p ON p.user_id = m.user_id
                        WHERE m.committee_id = c.id), '[]'::jsonb),
    'papers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.code || t.number, 'correction_round', t.correction_round,
                            'unit_code', t.unit_code, 'unit_name', t.unit_name, 'class_code', t.class_code,
                            'status', t.status, 'review_mode', t.review_mode, 'submitted_at', t.submitted_at,
                            'mine', t.trainer_id = auth.uid())
                          ORDER BY t.submitted_at)
                         FROM public.assessment_tools t
                        WHERE t.committee_id = c.id AND t.status = 'SUBMITTED'), '[]'::jsonb),
    'sitting', (SELECT jsonb_build_object('id', s.id, 'status', s.status, 'held_on', s.held_on, 'venue', s.venue,
                         'i_confirmed', (SELECT sm.confirmed_at IS NOT NULL FROM public.validation_sitting_members sm
                                          WHERE sm.sitting_id = s.id AND sm.user_id = auth.uid()),
                         'i_present', (SELECT sm.present FROM public.validation_sitting_members sm
                                        WHERE sm.sitting_id = s.id AND sm.user_id = auth.uid()))
                  FROM public.validation_sittings s WHERE s.committee_id = c.id AND s.status <> 'FINAL'),
    'last_venue', (SELECT s.venue FROM public.validation_sittings s WHERE s.committee_id = c.id
                    ORDER BY s.opened_at DESC LIMIT 1),
    'past', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'held_on', s.held_on, 'venue', s.venue,
                          'papers', (SELECT count(*) FROM public.validation_reviews v WHERE v.sitting_id = s.id))
                        ORDER BY s.held_on DESC)
                       FROM (SELECT * FROM public.validation_sittings WHERE committee_id = c.id AND status = 'FINAL'
                              ORDER BY held_on DESC LIMIT 10) s), '[]'::jsonb))
    ORDER BY c.name), '[]'::jsonb)
  FROM public.validation_committees c
  JOIN public.validation_committee_members me ON me.committee_id = c.id AND me.user_id = auth.uid()
  WHERE c.active;
$function$;

CREATE OR REPLACE FUNCTION public.committees_overview(p_department text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  is_demo boolean := public.demo_caller();
BEGIN
  IF NOT public.can_manage_committees(p_department, is_demo) THEN
    RAISE EXCEPTION 'Only the HOD of % can see this.', p_department USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'committees', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'sections', to_jsonb(c.sections), 'active', c.active,
        'not_ready', public.committee_not_ready_reason(c.id),
        'members', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'role', m.role,
                                'full_name', p.full_name, 'section', p.section)
                              ORDER BY CASE m.role WHEN 'CHAIR' THEN 0 WHEN 'SECRETARY' THEN 1 ELSE 2 END, p.full_name)
                             FROM public.validation_committee_members m
                             JOIN public.profiles p ON p.user_id = m.user_id
                            WHERE m.committee_id = c.id), '[]'::jsonb))
        ORDER BY c.active DESC, c.name)
      FROM public.validation_committees c WHERE c.demo = is_demo AND c.department = p_department), '[]'::jsonb),
    'people', coalesce((
      SELECT jsonb_agg(jsonb_build_object('user_id', p.user_id, 'full_name', p.full_name, 'section', p.section,
               'roles', (SELECT jsonb_agg(r.role) FROM public.user_roles r WHERE r.user_id = p.user_id))
        ORDER BY p.full_name)
      FROM public.profiles p
     WHERE p.department = p_department AND coalesce(public.is_demo_user(p.user_id), false) = is_demo
       AND public.is_account_approved(p.user_id) AND coalesce(p.full_name, '') <> ''), '[]'::jsonb),
    'papers', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', t.id, 'label', t.code || t.number, 'correction_round', t.correction_round, 'unit_code', t.unit_code,
               'unit_name', t.unit_name, 'class_code', t.class_code, 'section', t.section,
               'trainer', p.full_name, 'committee_id', t.committee_id, 'status', t.status, 'submitted_at', t.submitted_at)
        ORDER BY t.committee_id NULLS FIRST, t.submitted_at)
      FROM public.assessment_tools t LEFT JOIN public.profiles p ON p.user_id = t.trainer_id
     WHERE t.demo = is_demo AND t.department = p_department AND t.status <> 'DRAFT'), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.endorsement_overview(p_year integer, p_term text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
          'id', p.id, 'label', p.code || p.number, 'correction_round', p.correction_round, 'category', p.category, 'end_of_session', p.end_of_session,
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
$function$;

CREATE OR REPLACE FUNCTION public.print_room_json(_t assessment_tools)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'id', _t.id, 'label', _t.code || _t.number, 'correction_round', _t.correction_round, 'category', _t.category, 'end_of_session', _t.end_of_session,
    'unit_code', _t.unit_code, 'unit_name', _t.unit_name, 'class_code', _t.class_code, 'level', _t.level,
    'department', _t.department, 'session_year', _t.session_year, 'session_term', _t.session_term,
    'candidates', _t.candidates, 'special_printing', _t.special_printing, 'printing_notes', _t.printing_notes,
    'covers', _t.covers, 'trainer_id', _t.trainer_id,
    'trainer', (SELECT full_name FROM public.profiles WHERE user_id = _t.trainer_id),
    'administer_on', _t.administer_on, 'approved_at', _t.endorsed_at, 'last_review_id', _t.last_review_id,
    'print_status', _t.print_status, 'issue_code', _t.issue_code, 'print_count', _t.print_count,
    'stored_at', _t.stored_at, 'stored_by_name', _t.stored_by_name, 'store_location', _t.store_location,
    'issued_at', _t.issued_at, 'issued_by_name', _t.issued_by_name, 'issued_to', _t.issued_to,
    'issued_to_name', _t.issued_to_name, 'stand_in_reason', _t.stand_in_reason, 'received_at', _t.received_at,
    'files', (SELECT jsonb_agg(jsonb_build_object('kind', f.kind, 'storage_path', f.storage_path,
                        'file_name', f.file_name, 'pages', f.pages, 'copies', f.copies) ORDER BY f.kind)
                FROM public.assessment_tool_files f WHERE f.tool_id = _t.id));
$function$;

COMMIT;
