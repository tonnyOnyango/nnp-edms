-- Stage C: formative assessments on every home page.
--
-- formative_attention(p_role): what needs the signed-in person's attention in
-- the formative workflow, for the role they are using, plus their validation
-- committee work (whatever the role). One list of items:
--   { key, tone: action|info|done, title, detail, to, count, rows: [{label, sub}] }
-- Items with nothing in them are left out. The same list (by user) feeds the
-- morning summary email: formative_attention_for(user, role), service role only.
--
-- Printing: the trainer is emailed when their paper is printed, sealed and
-- stored, with the day and place to collect it (outbox kind PRINTED).

BEGIN;

CREATE OR REPLACE FUNCTION public.formative_attention_for(p_user uuid, p_role text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_demo boolean := coalesce(public.is_demo_user(p_user), false);
  today date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
  depts text[] := coalesce(public.hod_departments_of(p_user), '{}');
  items jsonb := '[]';
  item jsonb;
  per public.assessment_periods%ROWTYPE;
BEGIN
  IF p_user IS NULL THEN RETURN '[]'; END IF;

  SELECT * INTO per FROM public.assessment_periods
   WHERE assessment_periods.demo = v_demo AND kind = 'FORMATIVE' AND status = 'OPEN'
   ORDER BY opens_at DESC LIMIT 1;

  -- ---------------------------------------------------------------- committee work (any role)
  FOR item IN
    SELECT jsonb_build_object('key', 'sitting-' || s.id, 'tone', 'action',
             'title', 'Validation sitting in progress: ' || c.name,
             'detail', concat_ws(' · ', 'Opened ' || to_char(s.opened_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon HH24:MI'), s.venue),
             'to', '/committee/sitting/' || s.id, 'count', 1, 'rows', '[]'::jsonb)
      FROM public.validation_sittings s
      JOIN public.validation_committees c ON c.id = s.committee_id
      JOIN public.validation_committee_members m ON m.committee_id = c.id AND m.user_id = p_user
     WHERE s.status = 'OPEN' AND s.demo = v_demo
  LOOP items := items || item; END LOOP;

  FOR item IN
    SELECT jsonb_build_object('key', 'confirm-' || s.id, 'tone', 'action',
             'title', 'Confirm the record of the validation sitting',
             'detail', c.name || ' · ' || to_char(s.held_on, 'FMDD FMMonth'),
             'to', '/committee/sitting/' || s.id, 'count', 1, 'rows', '[]'::jsonb)
      FROM public.validation_sittings s
      JOIN public.validation_committees c ON c.id = s.committee_id
      JOIN public.validation_sitting_members sm ON sm.sitting_id = s.id AND sm.user_id = p_user
     WHERE s.status = 'CLOSED' AND sm.present AND sm.confirmed_at IS NULL AND s.demo = v_demo
  LOOP items := items || item; END LOOP;

  -- Chair and Secretary: papers waiting for a sitting, and corrections to check.
  WITH mine AS (
    SELECT c.id, c.name FROM public.validation_committees c
      JOIN public.validation_committee_members m ON m.committee_id = c.id AND m.user_id = p_user
     WHERE c.active AND m.role IN ('CHAIR', 'SECRETARY')
  ), waiting AS (
    SELECT t.*, (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id) AS trainer
      FROM public.assessment_tools t JOIN mine ON mine.id = t.committee_id
     WHERE t.status = 'SUBMITTED' AND t.demo = v_demo
  )
  SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
    SELECT jsonb_build_object('key', 'committee-full', 'tone', 'action',
             'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper waits' ELSE ' papers wait' END || ' for validation',
             'detail', 'Open a sitting for your committee when the members are together.',
             'to', '/committee', 'count', count(*),
             'rows', (SELECT jsonb_agg(r) FROM (SELECT jsonb_build_object(
                        'label', w.code || w.number || ' · ' || w.unit_code || ' · ' || w.class_code
                                 || CASE WHEN w.correction_round > 0 THEN ' · Correction ' || w.correction_round ELSE '' END,
                        'sub', concat_ws(' · ', w.trainer, 'submitted ' || to_char(w.submitted_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon'))) r
                        FROM waiting w WHERE w.review_mode = 'FULL' ORDER BY w.submitted_at LIMIT 5) z)) x
      FROM waiting WHERE review_mode = 'FULL' HAVING count(*) > 0
    UNION ALL
    SELECT jsonb_build_object('key', 'committee-minor', 'tone', 'action',
             'title', count(*) || CASE WHEN count(*) = 1 THEN ' corrected paper' ELSE ' corrected papers' END || ' to check',
             'detail', 'Minor corrections: the Chair or Secretary checks them, no sitting needed.',
             'to', '/committee', 'count', count(*),
             'rows', (SELECT jsonb_agg(r) FROM (SELECT jsonb_build_object(
                        'label', w.code || w.number || ' · ' || w.unit_code || ' · Correction ' || w.correction_round,
                        'sub', w.trainer) r
                        FROM waiting w WHERE w.review_mode = 'MINOR_CHECK' ORDER BY w.submitted_at LIMIT 5) z)) x
      FROM waiting WHERE review_mode = 'MINOR_CHECK' HAVING count(*) > 0
  ) s;
  items := items || item;

  -- ---------------------------------------------------------------- per role
  IF p_role = 'TRAINER' THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'returned', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' to correct',
               'detail', 'Tick each correction as you make it, then submit again.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code || ' · Correction ' || greatest(t.correction_round, 1),
                  'sub', coalesce('Due ' || to_char(v.due_on, 'FMDD FMMonth'), 'Returned')) ORDER BY t.updated_at)) x
        FROM public.assessment_tools t LEFT JOIN public.validation_reviews v ON v.id = t.last_review_id
       WHERE t.trainer_id = p_user AND t.status = 'RETURNED' HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'drafts', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' not submitted yet',
               'detail', 'Drafts are only seen by you until you submit them for validation.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                                                    'sub', 'Draft') ORDER BY t.created_at)) x
        FROM public.assessment_tools t
       WHERE t.trainer_id = p_user AND t.status = 'DRAFT' AND t.demo = v_demo HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'collect', 'tone', 'done',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper printed' ELSE ' papers printed' END || ' and ready for collection',
               'detail', 'Collect from the ' || public.assessment_word('AO', 'office') || ' on the day of the assessment.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', CASE WHEN t.administer_on IS NOT NULL THEN 'Collect ' || to_char(t.administer_on, 'FMDay FMDD FMMonth') END,
                                   CASE WHEN t.store_location IS NOT NULL THEN 'Stored: ' || t.store_location END))
                  ORDER BY t.administer_on NULLS LAST)) x
        FROM public.assessment_tools t
       WHERE t.trainer_id = p_user AND t.print_status = 'STORED' AND (t.administer_on IS NULL OR t.administer_on >= today)
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'received', 'tone', 'action',
               'title', 'Confirm you received ' || count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END,
               'detail', 'Issued to you by the ' || public.assessment_word('AO', 'office') || '.',
               'to', '/assessments/received', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                                                    'sub', 'Issued ' || to_char(t.issued_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon HH24:MI')) ORDER BY t.issued_at)) x
        FROM public.assessment_tools t
       WHERE coalesce(t.issued_to, t.trainer_id) = p_user AND t.print_status = 'ISSUED' AND t.received_at IS NULL
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'progress', 'tone', 'info',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' on the way',
               'detail', 'No action needed from you.',
               'to', '/assessments/mine', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code
                           || CASE WHEN t.correction_round > 0 THEN ' · Correction ' || t.correction_round ELSE '' END,
                  'sub', CASE t.status
                           WHEN 'SUBMITTED' THEN CASE WHEN t.review_mode = 'MINOR_CHECK' THEN 'Corrections being checked' ELSE 'Waiting for validation' END
                           WHEN 'VALIDATED' THEN 'Validated · with the ' || public.assessment_word('HOD', 'office')
                           WHEN 'HOD_ENDORSED' THEN 'With the ' || public.assessment_word('IQA', 'office')
                           WHEN 'IQA_ENDORSED' THEN 'With the ' || public.assessment_word('DP', 'office')
                           ELSE 'Approved · waiting to be printed' END) ORDER BY t.updated_at DESC)) x
        FROM public.assessment_tools t
       WHERE t.trainer_id = p_user AND t.demo = v_demo
         AND (t.status IN ('SUBMITTED', 'VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED')
              OR (t.status = 'ENDORSED' AND t.print_status IS NULL))
      HAVING count(*) > 0
    ) s;
    items := items || item;

  ELSIF p_role IN ('HOD', 'IQA', 'DP_ACADEMICS') THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'endorse', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' waiting for you to '
                        || lower(public.assessment_word(st, 'verb')),
               'detail', 'Validated papers: open each one, read the validation report, then ' || lower(public.assessment_word(st, 'verb')) || ' or send back.',
               'to', '/assessments/endorse', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code
                           || CASE WHEN t.correction_round > 0 THEN ' · Correction ' || t.correction_round ELSE '' END,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id), t.department,
                                   CASE WHEN t.administer_on IS NOT NULL THEN 'assessment ' || to_char(t.administer_on, 'FMDD FMMon') END))
                  ORDER BY t.administer_on NULLS LAST, t.updated_at)) x
        FROM public.assessment_tools t,
             LATERAL (SELECT CASE p_role WHEN 'HOD' THEN 'HOD' WHEN 'IQA' THEN 'IQA' ELSE 'DP' END AS st) w
       WHERE t.demo = v_demo
         AND ((p_role = 'HOD' AND t.status = 'VALIDATED' AND t.department = ANY (depts))
           OR (p_role = 'IQA' AND t.status = 'HOD_ENDORSED')
           OR (p_role = 'DP_ACADEMICS' AND t.status = 'IQA_ENDORSED'))
       GROUP BY w.st HAVING count(*) > 0
      UNION ALL
      -- HOD: the department timetable for the open period.
      SELECT jsonb_build_object('key', 'timetable', 'tone', CASE WHEN per.timetable_mode = 'MANDATORY' THEN 'action' ELSE 'info' END,
               'title', 'Department timetable not uploaded',
               'detail', CASE WHEN per.timetable_mode = 'MANDATORY'
                              THEN 'Required: papers cannot be printed until it is uploaded.'
                              ELSE 'Upload it so the ' || public.assessment_word('AO', 'office') || ' can plan printing.' END,
               'to', '/assessments/endorse', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object('label', d, 'sub', per.title))) x
        FROM unnest(depts) d
       WHERE p_role = 'HOD' AND per.id IS NOT NULL AND per.timetable_mode <> 'OFF'
         AND NOT EXISTS (SELECT 1 FROM public.assessment_timetables x
                          WHERE x.demo = v_demo AND x.department = d
                            AND x.session_year = per.session_year AND x.session_term = per.session_term)
      HAVING count(*) > 0
    ) s;
    items := items || item;

  ELSIF p_role = 'EXAM_OFFICER' THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'to-print', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' to print',
               'detail', 'Approved papers: print, seal and store them; the trainer is emailed when each is stored.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id), t.department,
                                   coalesce('assessment ' || to_char(t.administer_on, 'FMDay FMDD FMMonth'), 'no date yet')))
                  ORDER BY t.administer_on NULLS LAST, t.endorsed_at)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.status = 'ENDORSED' AND t.print_status IS NULL
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'to-issue', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' to issue in the next 3 days',
               'detail', 'Printed and stored: issue each one to its trainer on the day.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id),
                                   CASE WHEN t.administer_on = today THEN 'TODAY' ELSE to_char(t.administer_on, 'FMDay FMDD FMMonth') END,
                                   t.store_location))
                  ORDER BY t.administer_on)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.print_status = 'STORED'
         AND t.administer_on BETWEEN today AND today + 2
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'overdue-issue', 'tone', 'action',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' stored paper is' ELSE ' stored papers are' END || ' past the assessment date',
               'detail', 'Issue them, or check with the trainer whether the assessment moved.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id), 'was ' || to_char(t.administer_on, 'FMDD FMMon')))
                  ORDER BY t.administer_on)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.print_status = 'STORED' AND t.administer_on < today
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'not-received', 'tone', 'info',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' issued paper' ELSE ' issued papers' END || ' not yet confirmed by the trainer',
               'detail', 'Trainers confirm in the app that they received the paper.',
               'to', '/assessments/print-room', 'count', count(*),
               'rows', jsonb_agg(jsonb_build_object(
                  'label', t.code || t.number || ' · ' || t.unit_code || ' · ' || t.class_code,
                  'sub', concat_ws(' · ', coalesce(t.issued_to_name, (SELECT full_name FROM public.profiles WHERE user_id = t.trainer_id)),
                                   'issued ' || to_char(t.issued_at AT TIME ZONE 'Africa/Nairobi', 'FMDD FMMon')))
                  ORDER BY t.issued_at)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.print_status = 'ISSUED' AND t.received_at IS NULL
         AND t.issued_at < now() - interval '1 day'
      HAVING count(*) > 0
      UNION ALL
      SELECT jsonb_build_object('key', 'coming', 'tone', 'info',
               'title', count(*) || CASE WHEN count(*) = 1 THEN ' paper' ELSE ' papers' END || ' still in validation or approval',
               'detail', 'They reach the print room once approved.',
               'to', '/assessments', 'count', count(*),
               'rows', '[]'::jsonb) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo AND t.status IN ('SUBMITTED', 'RETURNED', 'VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED')
      HAVING count(*) > 0
    ) s;
    items := items || item;

  ELSIF p_role = 'SUPER_ADMIN' THEN
    SELECT coalesce(jsonb_agg(x), '[]') INTO item FROM (
      SELECT jsonb_build_object('key', 'pipeline', 'tone', 'info',
               'title', 'Formative papers this term',
               'detail', 'Where every paper is in the workflow.',
               'to', '/assessments', 'count', count(*),
               'rows', (SELECT jsonb_agg(jsonb_build_object('label', lbl, 'sub', n::text) ORDER BY ord) FROM (
                          SELECT ord, lbl, count(*) AS n FROM (
                            SELECT CASE
                                     WHEN t.status = 'DRAFT' THEN 1 WHEN t.status IN ('SUBMITTED') THEN 2
                                     WHEN t.status = 'RETURNED' THEN 3 WHEN t.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED') THEN 4
                                     WHEN t.print_status IS NULL THEN 5 WHEN t.print_status = 'STORED' THEN 6 ELSE 7 END AS ord,
                                   CASE
                                     WHEN t.status = 'DRAFT' THEN 'Drafts' WHEN t.status = 'SUBMITTED' THEN 'In validation'
                                     WHEN t.status = 'RETURNED' THEN 'Returned for correction'
                                     WHEN t.status IN ('VALIDATED', 'HOD_ENDORSED', 'IQA_ENDORSED') THEN 'Being approved'
                                     WHEN t.print_status IS NULL THEN 'To print' WHEN t.print_status = 'STORED' THEN 'Printed and stored'
                                     ELSE 'Issued' END AS lbl
                              FROM public.assessment_tools t
                             WHERE t.demo = v_demo
                               AND (per.id IS NULL OR (t.session_year = per.session_year AND t.session_term = per.session_term))) a
                          GROUP BY ord, lbl) b)) x
        FROM public.assessment_tools t
       WHERE t.demo = v_demo
         AND (per.id IS NULL OR (t.session_year = per.session_year AND t.session_term = per.session_term))
      HAVING count(*) > 0
    ) s;
    items := items || item;
  END IF;

  RETURN items;
END;
$$;

REVOKE ALL ON FUNCTION public.formative_attention_for(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.formative_attention_for(uuid, text) TO service_role;

-- For the signed-in person, for a role they hold (TRAINER is everyone's).
CREATE OR REPLACE FUNCTION public.formative_attention(p_role text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.formative_attention_for(auth.uid(),
    CASE WHEN p_role = 'TRAINER' OR public.has_role_name(auth.uid(), p_role) THEN p_role ELSE 'NONE' END);
$$;
REVOKE ALL ON FUNCTION public.formative_attention(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.formative_attention(text) TO authenticated;

-- ---------------------------------------------------------------- printed: email the trainer
ALTER TABLE public.assessment_mail_outbox DROP CONSTRAINT IF EXISTS assessment_mail_outbox_kind_check;
ALTER TABLE public.assessment_mail_outbox ADD CONSTRAINT assessment_mail_outbox_kind_check
  CHECK (kind IN ('RETURNED', 'PASSED', 'PRINTED'));

CREATE OR REPLACE FUNCTION public.assessment_tools_printed_mail()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.print_status = 'STORED' AND OLD.print_status IS NULL THEN
    INSERT INTO public.assessment_mail_outbox (demo, to_user, kind, payload)
    VALUES (NEW.demo, NEW.trainer_id, 'PRINTED', jsonb_build_object(
      'tool', NEW.code || NEW.number, 'unit_code', NEW.unit_code, 'unit_name', NEW.unit_name,
      'class_code', NEW.class_code, 'administer_on', NEW.administer_on, 'location', NEW.store_location,
      'office', public.assessment_word('AO', 'office'), 'printed_by', NEW.stored_by_name));
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS zz_printed_mail ON public.assessment_tools;
CREATE TRIGGER zz_printed_mail AFTER UPDATE OF print_status ON public.assessment_tools
  FOR EACH ROW EXECUTE FUNCTION public.assessment_tools_printed_mail();

COMMIT;
